(function (window) {
  'use strict';

  var PREFIX = 'thyroidcare_v1_';
  var KEYS = {
    settings: PREFIX + 'settings',
    checkins: PREFIX + 'checkins',
    labs: PREFIX + 'labs',
    pin: PREFIX + 'pin'
  };
  var SESSION_UNLOCK_KEY = PREFIX + 'unlocked';

  var DEFAULT_SETTINGS = {
    patient_name: '',
    surgery_date: '',
    surgery_note: '',
    default_dose_mcg: 50,
    tsh_target_min: 0.1,
    tsh_target_max: 0.5,
    next_checkup_date: '',
    next_checkup_note: '甲功五项 + 颈部超声',
    theme: 'auto'
  };

  var LOCAL_AUTH = { pin_enabled: false, authenticated: true };
  var ALLOWED_MOODS = { '': true, calm: true, happy: true, tired: true, stressed: true, low: true };
  var DAY_MS = 24 * 60 * 60 * 1000;
  var REQUEST_TIMEOUT_MS = 10000;

  function makeError(status, code, extra) {
    var err = { status: status, code: code };
    if (extra) {
      for (var k in extra) err[k] = extra[k];
    }
    return err;
  }

  function nowIso() {
    var d = new Date();
    return d.toISOString().replace(/\.[0-9]{3}Z$/, 'Z');
  }

  function todayIso() {
    var d = new Date();
    return localDateToIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  function localDateToIso(y, m, d) {
    return String(y) + '-' + pad2(m) + '-' + pad2(d);
  }

  function pad2(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    return (n < 10 ? '0' : '') + n;
  }

  function deepClone(obj) {
    return obj == null ? obj : JSON.parse(JSON.stringify(obj));
  }

  function stripBOM(text) {
    return text && text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  }

  function isPlainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
  }

  function parseJsonSafe(text) {
    if (typeof text !== 'string') return null;
    try { return JSON.parse(text); } catch (err) { return null; }
  }

  function isValidDateIso(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '');
  }

  function validDateStr(value, field, allowEmpty) {
    if (value == null || value === '') {
      if (allowEmpty) return '';
      throw makeError(400, 'invalid_' + field);
    }
    if (typeof value !== 'string') throw makeError(400, 'invalid_' + field);
    var s = value.trim();
    if (!isValidDateIso(s)) throw makeError(400, 'invalid_' + field);
    var d = new Date(s + 'T00:00:00');
    if (isNaN(d.getTime()) || localDateToIso(d.getFullYear(), d.getMonth() + 1, d.getDate()) !== s) {
      throw makeError(400, 'invalid_' + field);
    }
    return s;
  }

  function parseTimeStr(value, field) {
    if (value == null || value === '') return '';
    if (typeof value !== 'string') throw makeError(400, 'invalid_' + field);
    var s = value.trim();
    if (s === '') return '';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw makeError(400, 'invalid_' + field);
    return s;
  }

  function parseText(value, field, maxLen) {
    if (value == null) return '';
    if (typeof value !== 'string') throw makeError(400, 'invalid_' + field);
    var s = value.trim();
    if (s.length > maxLen) throw makeError(400, 'invalid_' + field);
    return s;
  }

  function parseBool(value, field) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && (value === 0 || value === 1)) return !!value;
    if (typeof value === 'string') {
      var low = value.trim().toLowerCase();
      if (low === 'true' || low === '1' || low === 'yes' || low === 'on') return true;
      if (low === 'false' || low === '0' || low === 'no' || low === 'off' || low === '') return false;
    }
    throw makeError(400, 'invalid_' + field);
  }

  function parseNumber(value, field, minV, maxV, allowNone) {
    if (value == null || value === '') {
      if (allowNone) return null;
      throw makeError(400, 'invalid_' + field);
    }
    if (typeof value === 'boolean') throw makeError(400, 'invalid_' + field);
    var num;
    if (typeof value === 'number') num = value;
    else if (typeof value === 'string') {
      num = Number(value.trim());
    } else {
      throw makeError(400, 'invalid_' + field);
    }
    if (!isFinite(num)) throw makeError(400, 'invalid_' + field);
    if (typeof minV === 'number' && num < minV) throw makeError(400, 'invalid_' + field);
    if (typeof maxV === 'number' && num > maxV) throw makeError(400, 'invalid_' + field);
    var rounded = Math.round(num);
    return Math.abs(num - rounded) < 1e-12 ? rounded : num;
  }

  function parseEnergy(value) {
    if (value == null || value === '') return null;
    var num;
    if (typeof value === 'number') num = value;
    else if (typeof value === 'string') num = Number(value.trim());
    else throw makeError(400, 'invalid_energy');
    if (!isFinite(num) || Math.floor(num) !== num) throw makeError(400, 'invalid_energy');
    if (num < 1 || num > 5) throw makeError(400, 'invalid_energy');
    return num;
  }

  function parseMood(value) {
    if (value == null) return '';
    if (typeof value !== 'string') throw makeError(400, 'invalid_mood');
    var mood = value.trim();
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_MOODS, mood)) throw makeError(400, 'invalid_mood');
    return mood;
  }

  function normalizeSettings(existing, payload) {
    if (!isPlainObject(payload)) throw makeError(400, 'invalid_settings');
    var out = {};
    var key;
    for (key in DEFAULT_SETTINGS) out[key] = existing && existing.hasOwnProperty(key) ? existing[key] : DEFAULT_SETTINGS[key];
    for (key in DEFAULT_SETTINGS) {
      if (payload.hasOwnProperty(key)) out[key] = payload[key];
    }

    out.patient_name = parseText(out.patient_name, 'patient_name', 100);
    out.surgery_date = validDateStr(out.surgery_date, 'surgery_date', true);
    out.surgery_note = parseText(out.surgery_note, 'surgery_note', 500);
    out.default_dose_mcg = parseNumber(out.default_dose_mcg, 'default_dose_mcg', 0, 2000, false);
    var tmin = parseNumber(out.tsh_target_min, 'tsh_target_min', 0, 100, false);
    var tmax = parseNumber(out.tsh_target_max, 'tsh_target_max', 0, 100, false);
    if (tmin > tmax) throw makeError(400, 'invalid_tsh_target');
    out.tsh_target_min = tmin;
    out.tsh_target_max = tmax;
    out.next_checkup_date = validDateStr(out.next_checkup_date, 'next_checkup_date', true);
    out.next_checkup_note = parseText(out.next_checkup_note, 'next_checkup_note', 500);
    if (typeof out.theme !== 'string' || (out.theme !== 'auto' && out.theme !== 'light' && out.theme !== 'dark')) {
      throw makeError(400, 'invalid_theme');
    }
    return out;
  }

  function normalizeCheckin(existing, payload) {
    if (!isPlainObject(payload)) throw makeError(400, 'invalid_payload');
    var base = existing || {
      med_taken: false,
      med_time: '',
      med_dose_mcg: null,
      sleep_hours: null,
      stayed_up_late: false,
      energy: null,
      mood: '',
      note: ''
    };
    var out = {
      med_taken: !!base.med_taken,
      med_time: base.med_time || '',
      med_dose_mcg: base.med_dose_mcg,
      sleep_hours: base.sleep_hours,
      stayed_up_late: !!base.stayed_up_late,
      energy: base.energy,
      mood: base.mood || '',
      note: base.note || ''
    };
    if (payload.hasOwnProperty('med_taken')) out.med_taken = parseBool(payload.med_taken, 'med_taken');
    if (payload.hasOwnProperty('med_time')) out.med_time = parseTimeStr(payload.med_time, 'med_time');
    if (payload.hasOwnProperty('med_dose_mcg')) out.med_dose_mcg = parseNumber(payload.med_dose_mcg, 'med_dose_mcg', 0, 2000, true);
    if (payload.hasOwnProperty('sleep_hours')) out.sleep_hours = parseNumber(payload.sleep_hours, 'sleep_hours', 0, 24, true);
    if (payload.hasOwnProperty('stayed_up_late')) out.stayed_up_late = parseBool(payload.stayed_up_late, 'stayed_up_late');
    if (payload.hasOwnProperty('energy')) out.energy = parseEnergy(payload.energy);
    if (payload.hasOwnProperty('mood')) out.mood = parseMood(payload.mood);
    if (payload.hasOwnProperty('note')) out.note = parseText(payload.note, 'note', 1000);
    return out;
  }

  function normalizeLab(existing, payload) {
    if (!isPlainObject(payload)) throw makeError(400, 'invalid_payload');
    var base = existing || {
      test_date: '',
      hospital: '',
      tsh: null,
      ft3: null,
      ft4: null,
      tg: null,
      tgab: null,
      dose_mcg: null,
      dose_changed: false,
      ultrasound_note: '',
      note: ''
    };
    var out = {
      test_date: base.test_date || '',
      hospital: base.hospital || '',
      tsh: base.tsh,
      ft3: base.ft3,
      ft4: base.ft4,
      tg: base.tg,
      tgab: base.tgab,
      dose_mcg: base.dose_mcg,
      dose_changed: !!base.dose_changed,
      ultrasound_note: base.ultrasound_note || '',
      note: base.note || ''
    };
    if (!existing || payload.hasOwnProperty('test_date')) out.test_date = validDateStr(payload.test_date, 'test_date', false);
    if (payload.hasOwnProperty('hospital')) out.hospital = parseText(payload.hospital, 'hospital', 200);
    if (payload.hasOwnProperty('tsh')) out.tsh = parseNumber(payload.tsh, 'tsh', 0, 1000, true);
    if (payload.hasOwnProperty('ft3')) out.ft3 = parseNumber(payload.ft3, 'ft3', 0, 1000, true);
    if (payload.hasOwnProperty('ft4')) out.ft4 = parseNumber(payload.ft4, 'ft4', 0, 1000, true);
    if (payload.hasOwnProperty('tg')) out.tg = parseNumber(payload.tg, 'tg', 0, 100000, true);
    if (payload.hasOwnProperty('tgab')) out.tgab = parseNumber(payload.tgab, 'tgab', 0, 100000, true);
    if (payload.hasOwnProperty('dose_mcg')) out.dose_mcg = parseNumber(payload.dose_mcg, 'dose_mcg', 0, 2000, true);
    if (payload.hasOwnProperty('dose_changed')) out.dose_changed = parseBool(payload.dose_changed, 'dose_changed');
    if (payload.hasOwnProperty('ultrasound_note')) out.ultrasound_note = parseText(payload.ultrasound_note, 'ultrasound_note', 2000);
    if (payload.hasOwnProperty('note')) out.note = parseText(payload.note, 'note', 2000);
    return out;
  }

  function labDedupeKey(lab) {
    function norm(v) {
      if (v == null || v === '') return null;
      var n = Number(v);
      if (!isFinite(n)) return v;
      return Math.round(n * 10000) / 10000;
    }
    return [
      lab.test_date || '',
      (lab.hospital || '').trim(),
      norm(lab.tsh),
      norm(lab.ft4),
      norm(lab.ft3),
      norm(lab.tg),
      norm(lab.tgab),
      norm(lab.dose_mcg)
    ].join('\u0001');
  }

  function compareCheckinDesc(a, b) {
    if (a.date === b.date) return 0;
    return a.date > b.date ? -1 : 1;
  }

  function compareLabDesc(a, b) {
    if (a.test_date !== b.test_date) return a.test_date > b.test_date ? -1 : 1;
    if ((a.id || 0) !== (b.id || 0)) return (a.id || 0) > (b.id || 0) ? -1 : 1;
    return 0;
  }

  function roundHalfEven(value, digits) {
    if (digits == null) digits = 0;
    var factor = Math.pow(10, digits);
    var x = value * factor;
    var sign = x < 0 ? -1 : 1;
    x = Math.abs(x);
    var floor = Math.floor(x + 1e-12);
    var diff = x - floor;
    var rounded;
    if (diff > 0.5 + 1e-12) rounded = floor + 1;
    else if (diff < 0.5 - 1e-12) rounded = floor;
    else rounded = floor % 2 === 0 ? floor : floor + 1;
    return sign * rounded / factor;
  }

  function toUtcMs(isoDate) {
    var parts = String(isoDate).split('-');
    if (parts.length !== 3) return NaN;
    return Date.UTC(+parts[0], +parts[1] - 1, +parts[2]);
  }

  function daysBetween(aIso, bIso) {
    var diff = toUtcMs(bIso) - toUtcMs(aIso);
    return Math.round(diff / DAY_MS);
  }

  function parseDays(value) {
    if (value == null || value === '') return 90;
    if (typeof value === 'number' && isFinite(value) && Math.floor(value) === value) return value < 0 ? 0 : value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
      var n = parseInt(value, 10);
      return n < 0 ? 0 : n;
    }
    throw makeError(400, 'invalid_days');
  }

  function parseId(value) {
    if (typeof value === 'number' && isFinite(value) && Math.floor(value) === value) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return parseInt(value, 10);
    throw makeError(400, 'invalid_id');
  }

  function parseCsv(text) {
    var src = stripBOM(String(text == null ? '' : text));
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;
    var i = 0;
    for (; i < src.length; i += 1) {
      var ch = src.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (src.charAt(i + 1) === '"') {
            cell += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
        continue;
      }
      if (ch === '"') {
        inQuotes = true;
        continue;
      }
      if (ch === ',') {
        row.push(cell);
        cell = '';
        continue;
      }
      if (ch === '\r') {
        if (src.charAt(i + 1) === '\n') i += 1;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        continue;
      }
      if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        continue;
      }
      cell += ch;
    }
    row.push(cell);
    rows.push(row);

    while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
    return rows;
  }

  function csvEscape(value) {
    var s = value == null ? '' : String(value);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function rowsToCsv(header, rows) {
    var out = [header.map(csvEscape).join(',')];
    for (var i = 0; i < rows.length; i += 1) {
      out.push(rows[i].map(csvEscape).join(','));
    }
    return '\ufeff' + out.join('\r\n');
  }

  function extractErrorCode(data, status) {
    if (data && typeof data === 'object') {
      if (typeof data.code === 'string') return data.code;
      if (typeof data.error === 'string') return data.error;
    }
    return status === 0 ? 'network_error' : 'http_error';
  }

  function extractResponseErrorCode(data, status) {
    if (status === 401 && data && data.error === 'unauthorized') return 'unauthorized';
    if (data && typeof data.error === 'string') return data.error;
    return extractErrorCode(data, status);
  }

  function extractResponseErrorExtra(data, status) {
    if (status === 429 && data && data.retry_after != null) {
      return { retry_after: data.retry_after };
    }
    return null;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var opts = options ? Object.assign({}, options) : {};
    if (controller) opts.signal = controller.signal;
    var timer = null;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(makeError(0, 'timeout'));
      }, timeoutMs);
    });
    return Promise.race([
      fetch(url, opts),
      timeoutPromise
    ]).then(function (resp) {
      clearTimeout(timer);
      return resp;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  async function hashLocalPin(salt, pin) {
    var raw = String(salt) + ':' + String(pin);
    if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
      var bytes = new TextEncoder().encode(raw);
      var buf = await window.crypto.subtle.digest('SHA-256', bytes);
      var arr = Array.from(new Uint8Array(buf));
      return arr.map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    var h1 = 0x811c9dc5;
    var h2 = 0x01000193;
    for (var i = 0; i < raw.length; i += 1) {
      var c = raw.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 2654435761) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function randomLocalSalt() {
    if (window.crypto && window.crypto.getRandomValues) {
      var a = new Uint8Array(16);
      window.crypto.getRandomValues(a);
      return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    return String(Date.now()) + '_' + Math.random().toString(36).slice(2);
  }

  function readLocalPinRecord() {
    try {
      var raw = window.localStorage.getItem(KEYS.pin);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.salt && parsed.hash) return parsed;
    } catch (err) {}
    return null;
  }

  function isLocalSessionUnlocked() {
    try {
      return window.sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function setLocalSessionUnlocked(flag) {
    try {
      if (flag) window.sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
      else window.sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch (err) {}
  }

  class ThyroidStore {
    constructor() {
      this.mode = 'local';
      this._readyPromise = null;
      this._storageChecked = false;
      this._storageOk = false;
      this._memory = { settings: null, checkins: [], labs: [] };
    }

    async init() {
      if (this._readyPromise) return this._readyPromise;
      var self = this;
      this._readyPromise = (async function () {
        try {
          var resp = await fetchWithTimeout('/api/health', { method: 'GET', credentials: 'same-origin' }, 3000);
          self.mode = resp && resp.ok ? 'server' : 'local';
        } catch (err) {
          self.mode = 'local';
        }
        if (self.mode === 'local') self._ensureStorage();
        return self.mode;
      })();
      return this._readyPromise;
    }

    async getMode() {
      await this.init();
      return this.mode;
    }

    async getAuthStatus() {
      await this.init();
      if (this.mode === 'server') return this._requestJson('GET', '/api/auth/status');
      var rec = readLocalPinRecord();
      if (!rec) return deepClone(LOCAL_AUTH);
      return { pin_enabled: true, authenticated: isLocalSessionUnlocked() };
    }

    async login(pin) {
      await this.init();
      if (this.mode === 'server') {
        return this._requestJson('POST', '/api/auth/login', { pin: pin == null ? '' : String(pin) });
      }
      var rec = readLocalPinRecord();
      if (!rec) return { ok: true, pin_enabled: false };
      var candidate = await hashLocalPin(rec.salt, pin == null ? '' : String(pin));
      if (candidate !== rec.hash) throw makeError(401, 'invalid_pin');
      setLocalSessionUnlocked(true);
      return { ok: true };
    }

    async logout() {
      await this.init();
      if (this.mode === 'server') return this._requestJson('POST', '/api/auth/logout');
      setLocalSessionUnlocked(false);
      return { ok: true };
    }

    async setPin(currentPin, newPin) {
      await this.init();
      if (this.mode === 'server') {
        return this._requestJson('POST', '/api/auth/set-pin', {
          current_pin: currentPin == null ? '' : String(currentPin),
          new_pin: newPin == null ? '' : String(newPin)
        });
      }
      var curStr = currentPin == null ? '' : String(currentPin);
      var nextStr = newPin == null ? '' : String(newPin).trim();
      if (nextStr.length > 64) throw makeError(400, 'invalid_new_pin');
      var rec = readLocalPinRecord();
      if (rec) {
        var check = await hashLocalPin(rec.salt, curStr);
        if (check !== rec.hash) throw makeError(401, 'invalid_current_pin');
      }
      if (!nextStr) {
        try { window.localStorage.removeItem(KEYS.pin); } catch (err) {}
        setLocalSessionUnlocked(false);
        return { ok: true, pin_enabled: false };
      }
      var salt = randomLocalSalt();
      var hash = await hashLocalPin(salt, nextStr);
      try {
        window.localStorage.setItem(KEYS.pin, JSON.stringify({ salt: salt, hash: hash }));
      } catch (err) {
        throw makeError(500, 'storage_unavailable');
      }
      setLocalSessionUnlocked(true);
      return { ok: true, pin_enabled: true };
    }

    async getSettings() {
      await this.init();
      if (this.mode === 'server') return this._requestJson('GET', '/api/settings');
      return deepClone(this._localSettings());
    }

    async saveSettings(settings) {
      await this.init();
      if (this.mode === 'server') return this._requestJson('PUT', '/api/settings', settings);
      var current = this._localSettings();
      var merged = normalizeSettings(current, settings || {});
      this._setLocalSettings(merged);
      return deepClone(merged);
    }

    async listCheckins(days) {
      await this.init();
      if (this.mode === 'server') {
        var d = parseDays(days == null ? 90 : days);
        var payload = await this._requestJson('GET', '/api/checkins?days=' + encodeURIComponent(String(d)));
        return payload && payload.items ? payload.items : [];
      }
      return this._localListCheckins(parseDays(days == null ? 90 : days));
    }

    async saveCheckin(record) {
      await this.init();
      if (this.mode === 'server') return this._requestJson('POST', '/api/checkins', record);
      if (!isPlainObject(record)) throw makeError(400, 'invalid_payload');
      var date = validDateStr(record.date, 'date', false);
      var items = this._loadLocalArray('checkins');
      var existing = null;
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].date === date) { existing = items[i]; break; }
      }
      var normalized = normalizeCheckin(existing, Object.assign({}, record, { date: date }));
      var saved = {
        date: date,
        med_taken: !!normalized.med_taken,
        med_time: normalized.med_time || '',
        med_dose_mcg: normalized.med_dose_mcg,
        sleep_hours: normalized.sleep_hours,
        stayed_up_late: !!normalized.stayed_up_late,
        energy: normalized.energy,
        mood: normalized.mood || '',
        note: normalized.note || ''
      };
      if (existing) {
        for (i = 0; i < items.length; i += 1) if (items[i].date === date) items[i] = saved;
      } else {
        items.push(saved);
      }
      items.sort(compareCheckinDesc);
      this._saveLocalArray('checkins', items);
      return Object.assign({ ok: true }, deepClone(saved));
    }

    async deleteCheckin(date) {
      await this.init();
      if (this.mode === 'server') return this._requestJson('DELETE', '/api/checkins/' + encodeURIComponent(validDateStr(date, 'date', false)));
      var key = validDateStr(date, 'date', false);
      var items = this._loadLocalArray('checkins');
      var next = [];
      for (var i = 0; i < items.length; i += 1) if (items[i].date !== key) next.push(items[i]);
      this._saveLocalArray('checkins', next);
      return { ok: true };
    }

    async listLabs() {
      await this.init();
      if (this.mode === 'server') {
        var payload = await this._requestJson('GET', '/api/labs');
        return payload && payload.items ? payload.items : [];
      }
      return this._localListLabs();
    }

    async createLab(record) {
      await this.init();
      if (this.mode === 'server') return this._requestJson('POST', '/api/labs', record);
      if (!isPlainObject(record)) throw makeError(400, 'invalid_payload');
      var rec = normalizeLab(null, record);
      var items = this._loadLocalArray('labs');
      var maxId = 0;
      for (var i = 0; i < items.length; i += 1) if ((items[i].id || 0) > maxId) maxId = items[i].id || 0;
      var ts = nowIso();
      var saved = {
        id: maxId + 1,
        test_date: rec.test_date,
        hospital: rec.hospital || '',
        tsh: rec.tsh,
        ft3: rec.ft3,
        ft4: rec.ft4,
        tg: rec.tg,
        tgab: rec.tgab,
        dose_mcg: rec.dose_mcg,
        dose_changed: !!rec.dose_changed,
        ultrasound_note: rec.ultrasound_note || '',
        note: rec.note || '',
        created_at: ts,
        updated_at: ts
      };
      items.push(saved);
      items.sort(compareLabDesc);
      this._saveLocalArray('labs', items);
      return deepClone(saved);
    }

    async updateLab(id, record) {
      await this.init();
      var labId = parseId(id);
      if (this.mode === 'server') return this._requestJson('PUT', '/api/labs/' + encodeURIComponent(String(labId)), record);
      if (!isPlainObject(record)) throw makeError(400, 'invalid_payload');
      var items = this._loadLocalArray('labs');
      var idx = -1;
      for (var i = 0; i < items.length; i += 1) if (items[i].id === labId) { idx = i; break; }
      if (idx === -1) throw makeError(404, 'not_found');
      var existing = items[idx];
      var rec = normalizeLab(existing, record);
      var updated = {
        id: existing.id,
        test_date: rec.test_date,
        hospital: rec.hospital || '',
        tsh: rec.tsh,
        ft3: rec.ft3,
        ft4: rec.ft4,
        tg: rec.tg,
        tgab: rec.tgab,
        dose_mcg: rec.dose_mcg,
        dose_changed: !!rec.dose_changed,
        ultrasound_note: rec.ultrasound_note || '',
        note: rec.note || '',
        created_at: existing.created_at || '',
        updated_at: nowIso()
      };
      items[idx] = updated;
      items.sort(compareLabDesc);
      this._saveLocalArray('labs', items);
      return deepClone(updated);
    }

    async deleteLab(id) {
      await this.init();
      var labId = parseId(id);
      if (this.mode === 'server') return this._requestJson('DELETE', '/api/labs/' + encodeURIComponent(String(labId)));
      var items = this._loadLocalArray('labs');
      var next = [];
      for (var i = 0; i < items.length; i += 1) if (items[i].id !== labId) next.push(items[i]);
      this._saveLocalArray('labs', next);
      return { ok: true };
    }

    async getSummary() {
      await this.init();
      if (this.mode === 'server') return this._requestJson('GET', '/api/summary');
      return this._buildLocalSummary();
    }

    async exportJson() {
      await this.init();
      if (this.mode === 'server') return this._requestText('GET', '/api/export/json');
      return JSON.stringify(this._buildExportObject(), null, 2);
    }

    async importJson(obj, replace) {
      await this.init();
      if (typeof obj === 'string') {
        obj = parseJsonSafe(obj);
      }
      if (!isPlainObject(obj)) throw makeError(400, 'invalid_payload');
      if (typeof replace === 'undefined') replace = false;
      if (this.mode === 'server') {
        return this._requestJson('POST', '/api/import/json?replace=' + encodeURIComponent(replace ? 'true' : 'false'), obj);
      }
      return this._importBackupLocal(obj, !!replace);
    }

    async exportCsv(type) {
      await this.init();
      var ctype = String(type || '').toLowerCase();
      if (ctype !== 'labs' && ctype !== 'checkins') throw makeError(400, 'invalid_type');
      if (this.mode === 'server') {
        var text = await this._requestText('GET', '/api/export/csv?type=' + encodeURIComponent(ctype));
        if (!text || text.charCodeAt(0) !== 0xFEFF) text = '\ufeff' + (text || '');
        return text;
      }
      return this._buildCsv(ctype);
    }

    async importCsv(type, csvText) {
      await this.init();
      var ctype = String(type || '').toLowerCase();
      if (ctype !== 'labs' && ctype !== 'checkins') throw makeError(400, 'invalid_type');
      var rows = parseCsv(csvText || '');
      if (!rows.length || (rows.length === 1 && rows[0].length === 1 && rows[0][0] === '')) {
        return { ok: true, settings_imported: 0, checkins_imported: 0, labs_imported: 0, labs_skipped: 0, replaced: false };
      }
      var headers = rows[0].map(function (h) { return String(h || '').trim(); });
      var items = [];
      for (var i = 1; i < rows.length; i += 1) {
        if (rows[i].length === 1 && rows[i][0] === '') continue;
        var obj = {};
        for (var j = 0; j < headers.length; j += 1) {
          obj[headers[j]] = rows[i][j] == null ? '' : rows[i][j];
        }
        items.push(obj);
      }
      var backup = {};
      backup[ctype] = items;
      return this.importJson(backup, false);
    }

    async loadSampleData() {
      await this.init();
      var today = new Date();
      var checkins = [];
      var moods = ['calm', 'happy', 'tired', 'calm', 'low', 'calm', 'stressed', 'calm', 'happy', 'calm', 'tired', 'calm', 'happy', 'calm'];
      var notes = ['睡眠不错', '晨起精神可以', '午后略困', '散步 30 分钟', '加班后略疲惫', '胃口尚可', '晚睡一次', '状态稳定', '复查前提醒', '心情不错', '轻微心悸，已记录', '饮食清淡', '恢复顺利', '今天状态平稳'];
      for (var i = 13; i >= 0; i -= 1) {
        var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
        var iso = localDateToIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
        var medTaken = i !== 7;
        var dose = i < 3 ? 37.5 : 50;
        checkins.push({
          date: iso,
          med_taken: medTaken,
          med_time: medTaken ? (i % 4 === 0 ? '07:05' : i % 4 === 1 ? '07:18' : i % 4 === 2 ? '07:12' : '07:22') : '',
          med_dose_mcg: medTaken ? dose : null,
          sleep_hours: i % 5 === 0 ? 6.5 : i % 5 === 1 ? 7.2 : i % 5 === 2 ? 7.8 : i % 5 === 3 ? 8.0 : 7.4,
          stayed_up_late: i === 5 || i === 7,
          energy: i % 4 === 0 ? 4 : i % 4 === 1 ? 5 : i % 4 === 2 ? 3 : 4,
          mood: moods[13 - i],
          note: notes[13 - i]
        });
      }

      function isoDaysAgo(days) {
        var x = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
        return localDateToIso(x.getFullYear(), x.getMonth() + 1, x.getDate());
      }

      var labs = [
        {
          test_date: isoDaysAgo(110), hospital: '市三甲医院核医学科', tsh: 0.78, ft3: 4.9, ft4: 17.8, tg: 1.4, tgab: 14.2, dose_mcg: 50, dose_changed: false,
          ultrasound_note: '术区恢复可，残余腺体未见明显异常回声', note: '继续 50μg，3 个月后复查'
        },
        {
          test_date: isoDaysAgo(80), hospital: '市三甲医院核医学科', tsh: 0.62, ft3: 5.0, ft4: 18.1, tg: 1.1, tgab: 11.8, dose_mcg: 50, dose_changed: false,
          ultrasound_note: '颈部淋巴结未见可疑肿大', note: '指标平稳，维持原剂量'
        },
        {
          test_date: isoDaysAgo(50), hospital: '市三甲医院核医学科', tsh: 0.18, ft3: 5.2, ft4: 19.0, tg: 0.82, tgab: 10.5, dose_mcg: 50, dose_changed: true,
          ultrasound_note: '无明显异常', note: 'TSH 偏低，医生建议下调至 37.5μg'
        },
        {
          test_date: isoDaysAgo(18), hospital: '市三甲医院内分泌门诊', tsh: 0.41, ft3: 4.7, ft4: 16.9, tg: 0.76, tgab: 9.8, dose_mcg: 37.5, dose_changed: false,
          ultrasound_note: '术后区未见明显复发征象', note: '调整后状态稳定，继续随访'
        }
      ];

      return this.importJson({ checkins: checkins, labs: labs }, false);
    }

    async clearAllData() {
      await this.init();
      if (this.mode === 'server') {
        var self = this;
        var checkins = await this.listCheckins(0);
        var labs = await this.listLabs();
        await Promise.all(checkins.map(function (row) { return self.deleteCheckin(row.date); }));
        await Promise.all(labs.map(function (row) { return self.deleteLab(row.id); }));
        return { ok: true, checkins_deleted: checkins.length, labs_deleted: labs.length };
      }
      var countCheckins = this._localListCheckins(0).length;
      var countLabs = this._localListLabs().length;
      this._saveLocalArray('checkins', []);
      this._saveLocalArray('labs', []);
      return { ok: true, checkins_deleted: countCheckins, labs_deleted: countLabs };
    }

    _buildLocalSummary() {
      var settings = this._localSettings();
      var labs = this._localListLabs();
      var today = todayIso();
      var start = this._shiftDate(today, -29);
      var rows = [];
      var allCheckins = this._loadLocalArray('checkins');
      for (var i = 0; i < allCheckins.length; i += 1) {
        if (allCheckins[i].date >= start && allCheckins[i].date <= today) rows.push(allCheckins[i]);
      }
      rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      var daysLogged = rows.length;
      var medTakenDays = 0;
      var sleeps = [];
      var energies = [];
      var lateNights = 0;
      var moodCounts = {};
      for (i = 0; i < rows.length; i += 1) {
        if (rows[i].med_taken) medTakenDays += 1;
        if (rows[i].sleep_hours != null) sleeps.push(rows[i].sleep_hours);
        if (rows[i].energy != null) energies.push(rows[i].energy);
        if (rows[i].stayed_up_late) lateNights += 1;
        if (rows[i].mood) moodCounts[rows[i].mood] = (moodCounts[rows[i].mood] || 0) + 1;
      }
      var adherenceRate = daysLogged ? roundHalfEven((medTakenDays / daysLogged) * 100, 1) : 0;
      var avgSleep = sleeps.length ? roundHalfEven(sleeps.reduce(function (a, b) { return a + b; }, 0) / sleeps.length, 1) : null;
      var avgEnergy = energies.length ? roundHalfEven(energies.reduce(function (a, b) { return a + b; }, 0) / energies.length, 1) : null;
      var todayRow = null;
      for (i = 0; i < allCheckins.length; i += 1) if (allCheckins[i].date === today) { todayRow = allCheckins[i]; break; }
      var cursor = todayRow && todayRow.med_taken ? today : this._shiftDate(today, -1);
      var streak = 0;
      var guard = 0;
      while (guard < 100000) {
        guard += 1;
        var hit = null;
        for (i = 0; i < allCheckins.length; i += 1) if (allCheckins[i].date === cursor) { hit = allCheckins[i]; break; }
        if (hit && hit.med_taken) {
          streak += 1;
          cursor = this._shiftDate(cursor, -1);
        } else {
          break;
        }
      }
      var daysUntil = null;
      if (settings.next_checkup_date) daysUntil = daysBetween(today, settings.next_checkup_date);
      return {
        settings: deepClone(settings),
        latest_lab: labs.length ? deepClone(labs[0]) : null,
        recent_labs: deepClone(labs.slice(0, 6)),
        stats_30d: {
          days_logged: daysLogged,
          med_taken_days: medTakenDays,
          adherence_rate: adherenceRate,
          streak_days: streak,
          avg_sleep_hours: avgSleep,
          late_nights: lateNights,
          avg_energy: avgEnergy,
          mood_counts: moodCounts
        },
        days_until_checkup: daysUntil
      };
    }

    _buildExportObject() {
      return {
        version: 1,
        exported_at: nowIso(),
        settings: this._localSettings(),
        checkins: this._localListCheckins(0),
        labs: this._localListLabs()
      };
    }

    _importBackupLocal(data, replace) {
      var stats = {
        ok: true,
        settings_imported: 0,
        checkins_imported: 0,
        labs_imported: 0,
        labs_skipped: 0,
        replaced: !!replace
      };

      if (data.settings != null) {
        var mergedSettings = normalizeSettings(this._localSettings(), data.settings);
        this._setLocalSettings(mergedSettings);
        stats.settings_imported = 1;
      }

      if (Array.isArray(data.checkins)) {
        for (var i = 0; i < data.checkins.length; i += 1) {
          if (!isPlainObject(data.checkins[i])) throw makeError(400, 'invalid_checkin');
          var date = validDateStr(data.checkins[i].date, 'date', false);
          var items = this._loadLocalArray('checkins');
          var existing = null;
          for (var j = 0; j < items.length; j += 1) if (items[j].date === date) { existing = items[j]; break; }
          var rec = normalizeCheckin(existing, data.checkins[i]);
          var saved = {
            date: date,
            med_taken: !!rec.med_taken,
            med_time: rec.med_time || '',
            med_dose_mcg: rec.med_dose_mcg,
            sleep_hours: rec.sleep_hours,
            stayed_up_late: !!rec.stayed_up_late,
            energy: rec.energy,
            mood: rec.mood || '',
            note: rec.note || ''
          };
          if (existing) {
            for (j = 0; j < items.length; j += 1) if (items[j].date === date) items[j] = saved;
          } else {
            items.push(saved);
          }
          items.sort(compareCheckinDesc);
          this._saveLocalArray('checkins', items);
          stats.checkins_imported += 1;
        }
      }

      if (Array.isArray(data.labs)) {
        var itemsLabs = replace ? [] : this._loadLocalArray('labs');
        var existingKeys = {};
        if (!replace) {
          for (i = 0; i < itemsLabs.length; i += 1) existingKeys[labDedupeKey(itemsLabs[i])] = true;
        }
        for (i = 0; i < data.labs.length; i += 1) {
          if (!isPlainObject(data.labs[i])) throw makeError(400, 'invalid_lab');
          var payload = {};
          for (var k in data.labs[i]) {
            if (k !== 'id' && k !== 'created_at' && k !== 'updated_at') payload[k] = data.labs[i][k];
          }
          var lab = normalizeLab(null, payload);
          var key = labDedupeKey(lab);
          if (!replace && existingKeys[key]) {
            stats.labs_skipped += 1;
            continue;
          }
          var maxId = 0;
          for (j = 0; j < itemsLabs.length; j += 1) if ((itemsLabs[j].id || 0) > maxId) maxId = itemsLabs[j].id || 0;
          var ts = nowIso();
          itemsLabs.push({
            id: maxId + 1,
            test_date: lab.test_date,
            hospital: lab.hospital || '',
            tsh: lab.tsh,
            ft3: lab.ft3,
            ft4: lab.ft4,
            tg: lab.tg,
            tgab: lab.tgab,
            dose_mcg: lab.dose_mcg,
            dose_changed: !!lab.dose_changed,
            ultrasound_note: lab.ultrasound_note || '',
            note: lab.note || '',
            created_at: ts,
            updated_at: ts
          });
          existingKeys[key] = true;
          stats.labs_imported += 1;
        }
        itemsLabs.sort(compareLabDesc);
        this._saveLocalArray('labs', itemsLabs);
      }

      return stats;
    }

    _buildCsv(type) {
      if (type === 'labs') {
        var labs = this._localListLabs();
        var rows = [];
        for (var i = 0; i < labs.length; i += 1) {
          rows.push([
            labs[i].id, labs[i].test_date, labs[i].hospital, labs[i].tsh, labs[i].ft3, labs[i].ft4,
            labs[i].tg, labs[i].tgab, labs[i].dose_mcg, labs[i].dose_changed ? 1 : 0,
            labs[i].ultrasound_note, labs[i].note
          ]);
        }
        return rowsToCsv(['id', 'test_date', 'hospital', 'tsh', 'ft3', 'ft4', 'tg', 'tgab', 'dose_mcg', 'dose_changed', 'ultrasound_note', 'note'], rows);
      }
      var checkins = this._localListCheckins(0);
      var rows2 = [];
      for (var j = 0; j < checkins.length; j += 1) {
        rows2.push([
          checkins[j].date, checkins[j].med_taken ? 1 : 0, checkins[j].med_time, checkins[j].med_dose_mcg,
          checkins[j].sleep_hours, checkins[j].stayed_up_late ? 1 : 0, checkins[j].energy, checkins[j].mood, checkins[j].note
        ]);
      }
      return rowsToCsv(['date', 'med_taken', 'med_time', 'med_dose_mcg', 'sleep_hours', 'stayed_up_late', 'energy', 'mood', 'note'], rows2);
    }

    _requestInit(method, body) {
      var init = { method: method, credentials: 'same-origin', headers: {} };
      if (body !== undefined) {
        init.body = JSON.stringify(body);
        init.headers['Content-Type'] = 'application/json; charset=utf-8';
      }
      return init;
    }

    async _requestJson(method, url, body) {
      var resp;
      try {
        resp = await fetchWithTimeout(url, this._requestInit(method, body), REQUEST_TIMEOUT_MS);
      } catch (err) {
        throw makeError(0, 'network_error');
      }
      var text = await resp.text();
      var data = text ? parseJsonSafe(text) : null;
      if (resp.ok) return data;
      throw makeError(resp.status, extractResponseErrorCode(data, resp.status), extractResponseErrorExtra(data, resp.status));
    }

    async _requestText(method, url, body) {
      var resp;
      try {
        resp = await fetchWithTimeout(url, this._requestInit(method, body), REQUEST_TIMEOUT_MS);
      } catch (err) {
        throw makeError(0, 'network_error');
      }
      var text = await resp.text();
      if (resp.ok) return text;
      var data = parseJsonSafe(text);
      throw makeError(resp.status, extractResponseErrorCode(data, resp.status), extractResponseErrorExtra(data, resp.status));
    }

    _ensureStorage() {
      if (this._storageChecked) return this._storageOk;
      this._storageChecked = true;
      try {
        var testKey = PREFIX + 'probe';
        window.localStorage.setItem(testKey, '1');
        window.localStorage.removeItem(testKey);
        this._storageOk = true;
      } catch (err) {
        this._storageOk = false;
      }
      return this._storageOk;
    }

    _loadLocalJson(key, fallback) {
      if (!this._ensureStorage()) return fallback;
      try {
        var raw = window.localStorage.getItem(KEYS[key]);
        if (raw == null || raw === '') return fallback;
        var parsed = parseJsonSafe(raw);
        return parsed == null ? fallback : parsed;
      } catch (err) {
        return fallback;
      }
    }

    _saveLocalJson(key, value) {
      if (!this._ensureStorage()) {
        this._memory[key] = deepClone(value);
        return;
      }
      try {
        window.localStorage.setItem(KEYS[key], JSON.stringify(value));
      } catch (err) {
        this._memory[key] = deepClone(value);
      }
    }

    _loadLocalArray(key) {
      var fallback = key === 'labs' ? [] : [];
      var value = this._loadLocalJson(key, this._memory[key] != null ? this._memory[key] : fallback);
      if (!Array.isArray(value)) value = fallback;
      return deepClone(value);
    }

    _saveLocalArray(key, arr) {
      this._saveLocalJson(key, arr);
    }

    _localSettings() {
      var stored = this._loadLocalJson('settings', this._memory.settings || DEFAULT_SETTINGS);
      if (!isPlainObject(stored)) stored = DEFAULT_SETTINGS;
      var normalized = normalizeSettings(DEFAULT_SETTINGS, stored);
      this._setLocalSettings(normalized);
      return normalized;
    }

    _setLocalSettings(settings) {
      this._memory.settings = deepClone(settings);
      this._saveLocalJson('settings', settings);
    }

    _localListCheckins(days) {
      var items = this._loadLocalArray('checkins');
      items.sort(compareCheckinDesc);
      if (!days || days <= 0) return deepClone(items);
      var cutoff = this._shiftDate(todayIso(), -(days - 1));
      var out = [];
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].date >= cutoff) out.push(items[i]);
      }
      return deepClone(out);
    }

    _localListLabs() {
      var items = this._loadLocalArray('labs');
      items.sort(compareLabDesc);
      return deepClone(items);
    }

    _shiftDate(iso, offsetDays) {
      var parts = String(iso).split('-');
      var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
      d.setDate(d.getDate() + offsetDays);
      return localDateToIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
  }

  var store = new ThyroidStore();
  window.ThyroidStore = store;
  store.init().catch(function () { return undefined; });
})(window);
