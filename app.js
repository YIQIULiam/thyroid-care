(function (window, document) {
  'use strict';

  if (!window || !document) return;

  var store = window.ThyroidStore;
  if (!store) return;

  var DAY_MS = 24 * 60 * 60 * 1000;
  var THEME_KEY = 'thyroidcare_theme';
  var THEMES = { light: true, dark: true, auto: true };
  var METRICS = [
    { key: 'tsh', label: 'TSH', unit: 'mIU/L', target: true },
    { key: 'ft4', label: 'FT4', unit: 'pmol/L' },
    { key: 'ft3', label: 'FT3', unit: 'pmol/L' },
    { key: 'tg', label: 'Tg', unit: 'ng/mL' },
    { key: 'tgab', label: 'TgAb', unit: 'IU/mL' }
  ];
  var MOODS = [
    { key: 'calm', label: '平静' },
    { key: 'happy', label: '开心' },
    { key: 'tired', label: '疲惫' },
    { key: 'stressed', label: '压力大' },
    { key: 'low', label: '低落' }
  ];
  var ENERGY = [1, 2, 3, 4, 5];
  var DOSES = [25, 50, 62.5, 75, 100, 125];

  var els = {};
  var state = {
    mode: 'local',
    auth: { pin_enabled: false, authenticated: true },
    settings: null,
    checkins: [],
    labs: [],
    summary: null,
    currentTheme: 'light',
    themePersist: null,
    selectedMetric: 'tsh',
    selectedDose: null,
    selectedChartLabId: null,
    dayModalDate: '',
    labModalId: null,
    confirmResolver: null,
    lockReason: '',
    dataReady: false,
    timerHandle: null,
    toastHandle: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function qsa(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj || {}, key);
  }

  function pad2(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    return (n < 10 ? '0' : '') + n;
  }

  function todayIso() {
    var d = new Date();
    return localDateToIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  function localDateToIso(y, m, d) {
    return String(y) + '-' + pad2(m) + '-' + pad2(d);
  }

  function shiftDate(iso, offsetDays) {
    var parts = String(iso || '').split('-');
    if (parts.length !== 3) return '';
    var dt = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    dt.setDate(dt.getDate() + offsetDays);
    return localDateToIso(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }

  function parseTimeToMinutes(timeStr) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(timeStr || ''))) return null;
    var parts = String(timeStr).split(':');
    return (+parts[0]) * 60 + (+parts[1]);
  }

  function minutesToClock(totalMinutes) {
    var mins = Math.max(0, Math.floor(totalMinutes));
    return pad2(Math.floor(mins / 60)) + ':' + pad2(mins % 60);
  }

  function parseDateLabel(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso) + 'T00:00:00');
    if (isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', weekday: 'short' }).format(d);
  }

  function parseLongDate(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso) + 'T00:00:00');
    if (isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(d);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function numOrNull(value) {
    if (value == null || value === '') return null;
    var num = Number(value);
    return isFinite(num) ? num : null;
  }

  function fmtNum(value, digits) {
    if (value == null || value === '') return '—';
    var n = Number(value);
    if (!isFinite(n)) return '—';
    var d = digits == null ? 2 : digits;
    var out = n.toFixed(d);
    out = out.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
    return out;
  }

  function fmtPct(value) {
    if (value == null || value === '') return '—';
    return fmtNum(value, 1) + '%';
  }

  function getMoodLabel(key) {
    for (var i = 0; i < MOODS.length; i += 1) {
      if (MOODS[i].key === key) return MOODS[i].label;
    }
    return '';
  }

  function getEnergyLabel(n) {
    var map = { 1: '很低', 2: '偏低', 3: '一般', 4: '不错', 5: '很好' };
    return map[n] || '';
  }

  function formatMoodCounts(counts) {
    var parts = [];
    for (var i = 0; i < MOODS.length; i += 1) {
      var key = MOODS[i].key;
      if (counts && counts[key]) parts.push('<span class="mood-pill"><b>' + escapeHtml(MOODS[i].label) + '</b> ' + escapeHtml(counts[key]) + ' 天</span>');
    }
    return parts.length ? parts.join('') : '<span class="mood-pill">暂无情绪记录</span>';
  }

  function isUnauthorized(err) {
    return !!(err && err.code === 'unauthorized');
  }

  function isFunction(value) {
    return typeof value === 'function';
  }

  function getChecked(el) {
    return !!(el && el.getAttribute('aria-checked') === 'true');
  }

  function setChecked(el, checked) {
    if (!el) return;
    el.setAttribute('aria-checked', checked ? 'true' : 'false');
  }

  function safeLocalStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function safeLocalStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      return false;
    }
    return true;
  }

  function safeLocalStorageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      return false;
    }
    return true;
  }

  function buildThemeIcon(theme) {
    var dark = theme === 'dark';
    var bg = dark ? '#1a2220' : '#ffffff';
    var ring = dark ? '#4cc2b0' : '#2e9e8f';
    var core = dark ? '#e6ece9' : '#1f2a28';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<rect width="64" height="64" rx="14" fill="' + bg + '"/>' +
      '<circle cx="32" cy="32" r="18" fill="none" stroke="' + ring + '" stroke-width="6"/>' +
      '<path d="M32 14c4.5 5.4 6.5 10 6.5 18S36.5 44.6 32 50c-4.5-5.4-6.5-10-6.5-18S27.5 19.4 32 14Z" fill="' + core + '" opacity="0.9"/>' +
      '</svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function applyTheme(theme) {
    var resolved = theme === 'dark' ? 'dark' : 'light';
    state.currentTheme = resolved;
    document.documentElement.setAttribute('data-theme', resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#111615' : '#f6f4ee');
    var iconHref = buildThemeIcon(resolved);
    qsa('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(function (link) {
      link.setAttribute('href', iconHref);
    });
    qsa('img.brand-icon, img.lock-icon').forEach(function (img) {
      img.setAttribute('src', iconHref);
    });
    if (els.themeToggle) {
      els.themeToggle.setAttribute('aria-label', resolved === 'dark' ? '切换至浅色主题' : '切换至深色主题');
      els.themeToggle.setAttribute('title', resolved === 'dark' ? '切换至浅色主题' : '切换至深色主题');
    }
  }

  function systemPrefersDark() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (err) {
      return false;
    }
  }

  function initialThemePreference() {
    var persisted = safeLocalStorageGet(THEME_KEY);
    if (persisted && THEMES[persisted]) {
      state.themePersist = persisted;
      return persisted === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : persisted;
    }
    state.themePersist = null;
    return systemPrefersDark() ? 'dark' : 'light';
  }

  function persistThemePreference(pref, syncSettings) {
    var nextPref = THEMES[pref] ? pref : 'light';
    if (nextPref === 'auto') {
      safeLocalStorageRemove(THEME_KEY);
    } else {
      safeLocalStorageSet(THEME_KEY, nextPref);
    }
    state.themePersist = nextPref;
    applyTheme(nextPref === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : nextPref);
    if (syncSettings !== false && state.settings) {
      saveSettingsToStore(Object.assign({}, state.settings, { theme: nextPref }), { quiet: true });
    }
  }

  function updateModeBadges() {
    if (els.modeBadge) {
      var isServer = state.mode === 'server';
      els.modeBadge.textContent = isServer ? '本机同步' : '手机离线';
      els.modeBadge.classList.toggle('server', isServer);
      els.modeBadge.title = isServer ? '当前连接本机服务端' : '当前使用离线本机存储';
    }
    if (els.settingsModeInfo) {
      els.settingsModeInfo.textContent = state.mode === 'server' ? '服务端模式 · 可同步' : '手机离线 · 本机存储';
    }
  }

  function updatePinSection() {
    var enabled = !!(state.auth && state.auth.pin_enabled);
    var server = state.mode === 'server';
    if (els.pinStatus) {
      els.pinStatus.textContent = enabled ? '已启用' : '未启用';
      els.pinStatus.classList.toggle('on', enabled);
    }
    if (els.pinDesc) {
      if (server) {
        els.pinDesc.textContent = enabled
          ? 'PIN 已启用，访问看板需输入 PIN 解锁。'
          : '当前为服务端模式，可在此启用或关闭 PIN。';
      } else {
        els.pinDesc.textContent = enabled
          ? '本机 PIN 锁已启用（仅保存在当前手机浏览器），重新打开或锁定后需输入 PIN 解锁。'
          : '可在当前手机本地启用 PIN 锁屏，防止旁人误看健康记录（数据不出设备）。';
      }
    }
    if (els.btnPinEdit) {
      els.btnPinEdit.disabled = false;
      els.btnPinEdit.textContent = enabled ? '修改 PIN' : '设置 PIN';
    }
    if (els.btnPinDisable) els.btnPinDisable.disabled = !enabled;
    if (els.btnLockNow) els.btnLockNow.disabled = !enabled;
    if (els.pinSection) els.pinSection.style.opacity = '1';
  }

  function openOverlay(el) {
    if (!el) return;
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
  }

  function closeOverlay(el) {
    if (!el) return;
    el.classList.add('hidden');
    if (!hasOpenModal()) document.body.classList.remove('modal-open');
  }

  function hasOpenModal() {
    return qsa('.modal:not(.hidden), .overlay:not(.hidden)').length > 0;
  }

  function closeAllPopovers() {
    if (els.chartPopover) {
      els.chartPopover.classList.add('hidden');
      els.chartPopover.innerHTML = '';
    }
    state.selectedChartLabId = null;
    qsa('.chart-dot.selected').forEach(function (dot) { dot.classList.remove('selected'); });
  }

  function closeModal(id) {
    var el = $(id);
    if (!el) return;
    el.classList.add('hidden');
    if (!hasOpenModal()) document.body.classList.remove('modal-open');
  }

  function openModal(id) {
    var el = $(id);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
  }

  function showToast(message, isError) {
    if (!els.toast) return;
    if (state.toastHandle) window.clearTimeout(state.toastHandle);
    els.toast.textContent = String(message || '');
    els.toast.classList.toggle('error', !!isError);
    els.toast.classList.remove('hidden');
    state.toastHandle = window.setTimeout(function () {
      els.toast.classList.add('hidden');
      els.toast.classList.remove('error');
    }, 2400);
  }

  function withApi(fn, silent) {
    return Promise.resolve()
      .then(fn)
      .catch(function (err) {
        if (isUnauthorized(err)) {
          handleUnauthorized();
          return null;
        }
        if (!silent) showToast(err && err.message ? err.message : '操作失败', true);
        return Promise.reject(err);
      });
  }

  function handleUnauthorized() {
    state.lockReason = '访问已锁定，请重新输入 PIN 解锁。';
    showLockOverlay(state.lockReason);
  }

  function showLockOverlay(message) {
    if (!els.lockOverlay) return;
    if (els.lockError) {
      els.lockError.textContent = message || 'ThyroidCare 已启用 PIN 访问锁';
      els.lockError.classList.toggle('hidden', !message);
    }
    openOverlay(els.lockOverlay);
    window.setTimeout(function () {
      if (els.lockPin) {
        els.lockPin.focus();
        els.lockPin.select();
      }
    }, 0);
  }

  function hideLockOverlay() {
    if (els.lockError) {
      els.lockError.textContent = '';
      els.lockError.classList.add('hidden');
    }
    closeOverlay(els.lockOverlay);
  }

  function updateThemeFromSettings(settings) {
    if (state.themePersist == null && settings && THEMES[settings.theme]) {
      state.themePersist = settings.theme;
    }
    var applied = state.themePersist && state.themePersist !== 'auto'
      ? state.themePersist
      : (state.themePersist === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : initialThemePreference());
    applyTheme(applied);
  }

  function buildSettingsPayloadFromForm() {
    return {
      patient_name: els.setPatientName ? els.setPatientName.value.trim() : '',
      surgery_date: els.setSurgeryDate ? els.setSurgeryDate.value : '',
      surgery_note: els.setSurgeryNote ? els.setSurgeryNote.value.trim() : '',
      default_dose_mcg: numOrNull(els.setDefaultDose && els.setDefaultDose.value),
      tsh_target_min: numOrNull(els.setTshMin && els.setTshMin.value),
      tsh_target_max: numOrNull(els.setTshMax && els.setTshMax.value),
      next_checkup_date: els.setNextCheckup ? els.setNextCheckup.value : '',
      next_checkup_note: els.setNextCheckupNote ? els.setNextCheckupNote.value.trim() : '',
      theme: state.themePersist || (state.settings && state.settings.theme) || 'auto'
    };
  }

  function fillSettingsForm(settings) {
    if (!settings) return;
    if (els.setPatientName) els.setPatientName.value = settings.patient_name || '';
    if (els.setSurgeryDate) els.setSurgeryDate.value = settings.surgery_date || '';
    if (els.setDefaultDose) els.setDefaultDose.value = settings.default_dose_mcg == null ? '' : settings.default_dose_mcg;
    if (els.setSurgeryNote) els.setSurgeryNote.value = settings.surgery_note || '';
    if (els.setTshMin) els.setTshMin.value = settings.tsh_target_min == null ? '' : settings.tsh_target_min;
    if (els.setTshMax) els.setTshMax.value = settings.tsh_target_max == null ? '' : settings.tsh_target_max;
    if (els.setNextCheckup) els.setNextCheckup.value = settings.next_checkup_date || '';
    if (els.setNextCheckupNote) els.setNextCheckupNote.value = settings.next_checkup_note || '';
  }

  function saveSettingsToStore(payload, opts) {
    opts = opts || {};
    return withApi(function () {
      return store.saveSettings(payload);
    }, !!opts.quiet).then(function (saved) {
      if (!saved) return null;
      state.settings = saved;
      if (saved.theme && THEMES[saved.theme]) {
        state.themePersist = saved.theme;
      }
      updateThemeFromSettings(saved);
      fillSettingsForm(saved);
      updateModeBadges();
      if (!opts.quiet) showToast('设置已保存');
      return saved;
    });
  }

  function renderEnergyRow(container, selectedValue, onPick, modalPrefix) {
    if (!container) return;
    var html = '';
    for (var i = 0; i < ENERGY.length; i += 1) {
      var value = ENERGY[i];
      var active = selectedValue === value ? ' active' : '';
      html += '<button type="button" class="energy-chip' + active + '" data-energy="' + value + '">' +
        '<b>' + value + '</b><span>' + escapeHtml(getEnergyLabel(value)) + '</span></button>';
    }
    container.innerHTML = html;
    if (isFunction(onPick)) {
      container.onclick = function (e) {
        var btn = e.target.closest('[data-energy]');
        if (!btn || !container.contains(btn)) return;
        var value = parseInt(btn.getAttribute('data-energy'), 10);
        onPick(value, modalPrefix);
      };
    }
  }

  function renderMoodRow(container, selectedValue, onPick) {
    if (!container) return;
    var html = '';
    for (var i = 0; i < MOODS.length; i += 1) {
      var mood = MOODS[i];
      html += '<button type="button" class="chip' + (selectedValue === mood.key ? ' active' : '') + '" data-mood="' + mood.key + '">' + escapeHtml(mood.label) + '</button>';
    }
    container.innerHTML = html;
    if (isFunction(onPick)) {
      container.onclick = function (e) {
        var btn = e.target.closest('[data-mood]');
        if (!btn || !container.contains(btn)) return;
        onPick(btn.getAttribute('data-mood'));
      };
    }
  }

  function getCheckinByDate(date) {
    for (var i = 0; i < state.checkins.length; i += 1) {
      if (state.checkins[i].date === date) return state.checkins[i];
    }
    return null;
  }

  function getTodayRecord() {
    return getCheckinByDate(todayIso());
  }

  function getSelectedDoseForToday() {
    var todayRow = getTodayRecord();
    if (todayRow && todayRow.med_dose_mcg != null) return todayRow.med_dose_mcg;
    if (state.selectedDose != null) return state.selectedDose;
    if (state.settings && state.settings.default_dose_mcg != null) return state.settings.default_dose_mcg;
    return null;
  }

  function syncTodayFormFromRecord(record) {
    var row = record || {};
    if (els.todaySleep) els.todaySleep.value = row.sleep_hours == null ? '' : row.sleep_hours;
    if (els.todayLate) setChecked(els.todayLate, !!row.stayed_up_late);
    if (els.todayNote) els.todayNote.value = row.note || '';
    if (els.todayEnergy) renderEnergyRow(els.todayEnergy, row.energy == null ? null : row.energy, handleTodayEnergyPick);
    if (els.todayMood) renderMoodRow(els.todayMood, row.mood || '', handleTodayMoodPick);
  }

  function ensureTodaySelectionState() {
    var today = getTodayRecord();
    if (today && today.med_dose_mcg != null) {
      state.selectedDose = today.med_dose_mcg;
    } else if (state.selectedDose == null && state.settings && state.settings.default_dose_mcg != null) {
      state.selectedDose = state.settings.default_dose_mcg;
    }
  }

  function renderTodayView() {
    ensureTodaySelectionState();
    var settings = state.settings || {};
    var today = todayIso();
    var todayRow = getTodayRecord();
    var hasTaken = !!(todayRow && todayRow.med_taken);
    var dose = hasTaken && todayRow.med_dose_mcg != null ? todayRow.med_dose_mcg : getSelectedDoseForToday();
    var dateLabel = parseLongDate(today);
    var greetHour = new Date().getHours();
    var greetName = settings.patient_name ? '，' + settings.patient_name : '';
    var greetText = greetHour < 5 ? '夜深了' : greetHour < 11 ? '早上好' : greetHour < 14 ? '中午好' : greetHour < 18 ? '下午好' : '晚上好';
    if (els.todayDateLabel) els.todayDateLabel.textContent = dateLabel;
    if (els.todayGreeting) els.todayGreeting.textContent = greetText + greetName;
    if (els.streakPill) {
      var streak = state.summary && state.summary.stats_30d ? state.summary.stats_30d.streak_days : 0;
      els.streakPill.textContent = '连续 ' + (streak || 0) + ' 天';
    }
    if (els.medStatusText) {
      els.medStatusText.textContent = hasTaken
        ? ('今日已打卡 · ' + (todayRow.med_time || '--:--') + ' · ' + (todayRow.med_dose_mcg == null ? '—' : todayRow.med_dose_mcg + 'μg'))
        : '今日尚未打卡';
    }
    if (els.btnMedTake) {
      els.btnMedTake.textContent = hasTaken ? '今日已打卡' : '一键打卡';
      els.btnMedTake.classList.toggle('is-taken', hasTaken);
      els.btnMedTake.disabled = hasTaken;
    }
    if (els.btnMedUndo) {
      els.btnMedUndo.classList.toggle('hidden', !hasTaken);
    }
    renderDoseChips(dose);
    renderTimers(todayRow);
    renderDotGrid();
    renderCheckupCard();
    if (els.todaySleep || els.todayLate || els.todayNote || els.todayEnergy || els.todayMood) {
      syncTodayFormFromRecord(Object.assign({}, todayRow || {}, {
        energy: state.todayEnergy != null ? state.todayEnergy : (todayRow ? todayRow.energy : null),
        mood: state.todayMood != null ? state.todayMood : (todayRow ? todayRow.mood : '')
      }));
    }
    if (els.todayRecordHint) {
      els.todayRecordHint.textContent = todayRow && todayRow.med_taken ? '已记录今日服药状态，可继续补充睡眠与情绪。' : '记录睡眠、精力、情绪，10 秒完成。';
    }
  }

  function renderDoseChips(selectedDose) {
    state.selectedDose = selectedDose != null ? Number(selectedDose) : state.selectedDose;
    if (!els.doseChips) return;
    var html = '';
    for (var i = 0; i < DOSES.length; i += 1) {
      var dose = DOSES[i];
      html += '<button type="button" class="chip' + (Number(selectedDose) === dose ? ' active' : '') + '" data-dose="' + dose + '">' + dose + '</button>';
    }
    els.doseChips.innerHTML = html;
  }

  function handleTodayEnergyPick(value) {
    state.todayEnergy = value;
    if (els.todayEnergy) renderEnergyRow(els.todayEnergy, value, handleTodayEnergyPick);
  }

  function handleTodayMoodPick(value) {
    state.todayMood = value;
    if (els.todayMood) renderMoodRow(els.todayMood, value, handleTodayMoodPick);
  }

  function handleDayEnergyPick(value) {
    if (state.dayModalData) state.dayModalData.energy = value;
    if (els.dmEnergy) renderEnergyRow(els.dmEnergy, value, handleDayEnergyPick);
  }

  function handleDayMoodPick(value) {
    if (state.dayModalData) state.dayModalData.mood = value;
    if (els.dmMood) renderMoodRow(els.dmMood, value, handleDayMoodPick);
  }

  function renderTimers(todayRow) {
    if (!els.timers) return;
    if (!todayRow || !todayRow.med_taken || !todayRow.med_time) {
      els.timers.innerHTML = '<div class="timer-empty">今日尚未记录服药时间，打卡后将显示早餐与进食倒计时。</div>';
      return;
    }
    var medMinutes = parseTimeToMinutes(todayRow.med_time);
    if (medMinutes == null) {
      els.timers.innerHTML = '<div class="timer-empty">今日未填写有效服药时间。</div>';
      return;
    }
    var now = new Date();
    var nowMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    var elapsed = nowMinutes - medMinutes;
    var rows = [
      {
        title: '空腹吃早餐窗口',
        hint: '服药后 45 分钟',
        target: 45,
        okText: '已可进食'
      },
      {
        title: '避开牛奶 / 豆浆 / 钙铁剂',
        hint: '服药后 4 小时',
        target: 240,
        okText: '已满 4 小时'
      }
    ];
    var html = '';
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var remain = row.target - elapsed;
      var pct = Math.max(0, Math.min(100, (elapsed / row.target) * 100));
      var ok = remain <= 0;
      html += '<div class="timer-row ' + (ok ? 'timer-ok' : 'timer-wait') + '">';
      html += '<div class="timer-info"><div class="timer-title">' + escapeHtml(row.title) + '</div><div class="timer-sub">' + escapeHtml(row.hint) + '</div></div>';
      html += '<div class="timer-right"><div class="timer-count">' + (ok ? escapeHtml(row.okText) : formatCountdown(remain)) + '</div></div>';
      html += '<div class="timer-bar"><span style="width:' + pct.toFixed(1) + '%"></span></div>';
      html += '</div>';
    }
    els.timers.innerHTML = html;
  }

  function formatCountdown(minutes) {
    var totalSeconds = Math.max(0, Math.round(minutes * 60));
    var h = Math.floor(totalSeconds / 3600);
    var m = Math.floor((totalSeconds % 3600) / 60);
    var s = totalSeconds % 60;
    if (h > 0) return h + '小时 ' + m + '分';
    return pad2(m) + ':' + pad2(s);
  }

  function renderDotGrid() {
    if (!els.dotGrid) return;
    var html = '';
    for (var i = 13; i >= 0; i -= 1) {
      var iso = shiftDate(todayIso(), -i);
      var row = getCheckinByDate(iso);
      var isToday = iso === todayIso();
      var taken = !!(row && row.med_taken);
      var day = new Date(String(iso) + 'T00:00:00').getDate();
      var week = new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(new Date(String(iso) + 'T00:00:00'));
      var cls = 'dot-day' + (taken ? ' taken' : ' missed') + (isToday ? ' today' : '');
      html += '<button type="button" class="' + cls + '" data-date="' + iso + '" aria-label="' + iso + ' ' + (taken ? '已打卡' : '未打卡') + '">';
      html += '<span class="dot-week">' + escapeHtml(week) + '</span><span class="dot">' + day + '</span>';
      html += '</button>';
    }
    els.dotGrid.innerHTML = html;
  }

  function renderCheckupCard() {
    if (!els.checkupCard) return;
    var settings = state.settings || {};
    if (!settings.next_checkup_date) {
      els.checkupCard.className = 'card checkup-card empty';
      els.checkupCard.innerHTML = '' +
        '<div class="checkup-left"><div class="checkup-num">—</div><div class="checkup-unit">复查</div></div>' +
        '<div class="checkup-body"><div class="checkup-title">尚未设置复查日期</div>' +
        '<div class="checkup-meta">去设置页补充下次复查日期，方便倒计时提醒与复诊速览。</div>' +
        '<div style="margin-top:10px"><button type="button" class="btn btn-soft btn-sm" data-go-tab="settings">前往设置</button></div></div>';
      return;
    }
    var today = todayIso();
    var days = Math.round((new Date(String(settings.next_checkup_date) + 'T00:00:00').getTime() - new Date(String(today) + 'T00:00:00').getTime()) / DAY_MS);
    var overdue = days < 0;
    els.checkupCard.className = 'card checkup-card' + (overdue ? ' overdue' : '');
    var leftText = overdue ? ('逾期 ' + Math.abs(days)) : (days === 0 ? '就是今天' : days);
    var unitText = overdue ? '天' : (days === 0 ? '' : '天后');
    els.checkupCard.innerHTML = '' +
      '<div class="checkup-left' + (overdue ? ' overdue' : '') + '"><div class="checkup-num">' + escapeHtml(leftText) + '</div><div class="checkup-unit">' + escapeHtml(unitText) + '</div></div>' +
      '<div class="checkup-body"><div class="checkup-title">下次复查</div>' +
      '<div class="checkup-meta">' + escapeHtml(parseLongDate(settings.next_checkup_date)) + (settings.next_checkup_note ? '<br>' + escapeHtml(settings.next_checkup_note) : '') + '</div>' +
      '</div>';
  }

  function currentMetricDef() {
    for (var i = 0; i < METRICS.length; i += 1) {
      if (METRICS[i].key === state.selectedMetric) return METRICS[i];
    }
    return METRICS[0];
  }

  function renderMetricTabs() {
    if (!els.metricTabs) return;
    var html = '';
    for (var i = 0; i < METRICS.length; i += 1) {
      var m = METRICS[i];
      html += '<button type="button" class="metric-tab' + (m.key === state.selectedMetric ? ' active' : '') + '" data-metric="' + m.key + '">' + escapeHtml(m.label) + '</button>';
    }
    els.metricTabs.innerHTML = html;
    if (els.chartSub) {
      var metric = currentMetricDef();
      if (metric.key === 'tsh' && state.settings) {
        els.chartSub.textContent = 'TSH 目标区间 ' + fmtNum(state.settings.tsh_target_min, 2) + '–' + fmtNum(state.settings.tsh_target_max, 2) + ' ' + metric.unit;
      } else {
        els.chartSub.textContent = metric.label + ' 趋势 · ' + metric.unit;
      }
    }
  }

  function chartData() {
    var metric = currentMetricDef();
    var rows = state.labs.slice().filter(function (lab) { return lab && lab[metric.key] != null && lab.test_date; });
    rows.sort(function (a, b) {
      if (a.test_date !== b.test_date) return a.test_date < b.test_date ? -1 : 1;
      return (a.id || 0) - (b.id || 0);
    });
    return rows;
  }

  function renderChart() {
    if (!els.chartSvg) return;
    closeAllPopovers();
    renderMetricTabs();
    var metric = currentMetricDef();
    var rows = chartData();
    if (!rows.length) {
      els.chartSvg.innerHTML = '<text class="chart-empty" x="170" y="115">暂无 ' + escapeHtml(metric.label) + ' 化验数据</text>';
      if (els.chartPopover) els.chartPopover.classList.add('hidden');
      return;
    }
    var plot = { left: 42, right: 14, top: 18, bottom: 34 };
    var width = 340;
    var height = 230;
    var plotW = width - plot.left - plot.right;
    var plotH = height - plot.top - plot.bottom;
    var values = rows.map(function (r) { return Number(r[metric.key]); }).filter(function (n) { return isFinite(n); });
    var minV = Math.min.apply(Math, values);
    var maxV = Math.max.apply(Math, values);
    if (metric.key === 'tsh' && state.settings) {
      minV = Math.min(minV, Number(state.settings.tsh_target_min));
      maxV = Math.max(maxV, Number(state.settings.tsh_target_max));
    }
    if (!isFinite(minV) || !isFinite(maxV)) {
      minV = 0;
      maxV = 1;
    }
    if (minV === maxV) {
      minV -= 1;
      maxV += 1;
    }
    var pad = (maxV - minV) * 0.16;
    if (!isFinite(pad) || pad <= 0) pad = Math.max(1, Math.abs(maxV) * 0.2 || 1);
    minV -= pad;
    maxV += pad;
    if (metric.key === 'tsh' && state.settings) {
      minV = Math.min(minV, Number(state.settings.tsh_target_min) - pad * 0.1);
      maxV = Math.max(maxV, Number(state.settings.tsh_target_max) + pad * 0.1);
    }
    function yFor(value) {
      return plot.top + (maxV - value) / (maxV - minV) * plotH;
    }
    function xFor(index) {
      if (rows.length === 1) return plot.left + plotW / 2;
      return plot.left + (plotW * index) / (rows.length - 1);
    }
    function valueLabel(value) {
      return fmtNum(value, value >= 10 ? 1 : 2);
    }

    var gridCount = 4;
    var tickVals = [];
    for (var i = 0; i <= gridCount; i += 1) tickVals.push(minV + ((maxV - minV) * i) / gridCount);

    var path = '';
    var area = '';
    var points = '';
    var hits = '';
    var labels = '';
    var doseLines = '';
    var linePts = [];
    for (i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var x = xFor(i);
      var y = yFor(Number(row[metric.key]));
      linePts.push([x, y]);
      path += (i === 0 ? 'M' : ' L') + x.toFixed(2) + ' ' + y.toFixed(2);
      if (i === 0) {
        area = 'M ' + x.toFixed(2) + ' ' + (plot.top + plotH).toFixed(2) + ' L ' + x.toFixed(2) + ' ' + y.toFixed(2);
      } else {
        area += ' L ' + x.toFixed(2) + ' ' + y.toFixed(2);
      }
      if (row.dose_changed) {
        doseLines += '<line class="chart-dose-line" x1="' + x.toFixed(2) + '" y1="' + plot.top + '" x2="' + x.toFixed(2) + '" y2="' + (plot.top + plotH) + '"/>';
        doseLines += '<text class="chart-dose-label" x="' + x.toFixed(2) + '" y="' + (plot.top + 10) + '" text-anchor="middle">调药 ' + escapeHtml(fmtNum(row.dose_mcg, 0)) + 'μg</text>';
      }
      points += '<circle class="chart-dot' + (state.selectedChartLabId === row.id ? ' selected' : '') + '" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="4.2" data-lab-id="' + row.id + '"/>';
      hits += '<circle class="chart-hit" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="11" data-lab-id="' + row.id + '"/>';
      labels += '<text class="chart-dot-label" x="' + x.toFixed(2) + '" y="' + (plot.top + plotH + 14) + '" text-anchor="middle">' + escapeHtml(parseDateLabel(row.test_date)) + '</text>';
    }
    area += ' L ' + linePts[linePts.length - 1][0].toFixed(2) + ' ' + (plot.top + plotH).toFixed(2) + ' Z';

    var svg = [];
    svg.push('<rect x="0" y="0" width="340" height="230" fill="transparent"/>');
    if (metric.key === 'tsh' && state.settings) {
      var bandTop = yFor(Number(state.settings.tsh_target_max));
      var bandBottom = yFor(Number(state.settings.tsh_target_min));
      svg.push('<rect class="chart-target" x="' + plot.left + '" y="' + Math.min(bandTop, bandBottom).toFixed(2) + '" width="' + plotW + '" height="' + Math.abs(bandBottom - bandTop).toFixed(2) + '" rx="10"/>');
      svg.push('<text class="chart-target-label" x="' + (plot.left + plotW - 2) + '" y="' + (Math.min(bandTop, bandBottom) + 10).toFixed(2) + '" text-anchor="end">目标区间</text>');
    }
    for (i = 0; i <= gridCount; i += 1) {
      var yy = plot.top + (plotH * i) / gridCount;
      var val = tickVals[gridCount - i];
      svg.push('<line class="chart-grid-line" x1="' + plot.left + '" y1="' + yy.toFixed(2) + '" x2="' + (plot.left + plotW) + '" y2="' + yy.toFixed(2) + '"/>');
      svg.push('<text class="chart-axis-label" x="' + (plot.left - 6) + '" y="' + (yy + 3).toFixed(2) + '" text-anchor="end">' + valueLabel(val) + '</text>');
    }
    svg.push('<line class="chart-grid-line" x1="' + plot.left + '" y1="' + (plot.top + plotH) + '" x2="' + (plot.left + plotW) + '" y2="' + (plot.top + plotH) + '"/>');
    svg.push('<path class="chart-area" d="' + area + '"/>');
    svg.push('<path class="chart-line" d="' + path + '"/>');
    svg.push(doseLines);
    svg.push(points);
    svg.push(hits);
    svg.push(labels);
    els.chartSvg.setAttribute('viewBox', '0 0 340 230');
    els.chartSvg.innerHTML = svg.join('');
  }

  function renderChartPopover(labId) {
    var lab = null;
    for (var i = 0; i < state.labs.length; i += 1) {
      if (String(state.labs[i].id) === String(labId)) { lab = state.labs[i]; break; }
    }
    if (!lab || !els.chartPopover) return;
    state.selectedChartLabId = lab.id;
    var metric = currentMetricDef();
    var value = lab[metric.key];
    var parts = [];
    parts.push('<div class="pop-head"><div class="pop-date">' + escapeHtml(parseLongDate(lab.test_date)) + '</div><button type="button" class="pop-close" data-pop-close aria-label="关闭">×</button></div>');
    parts.push('<div class="pop-value"><b>' + escapeHtml(fmtNum(value, metric.key === 'tsh' ? 2 : 2)) + '</b><span>' + escapeHtml(metric.label + ' ' + metric.unit) + '</span></div>');
    parts.push('<div class="pop-meta">');
    parts.push('<div>医院：' + escapeHtml(lab.hospital || '—') + '</div>');
    parts.push('<div>剂量：' + escapeHtml(lab.dose_mcg == null ? '—' : lab.dose_mcg + ' μg') + (lab.dose_changed ? ' · 调药记录' : '') + '</div>');
    if (metric.key === 'tsh' && state.settings) {
      var tmin = Number(state.settings.tsh_target_min);
      var tmax = Number(state.settings.tsh_target_max);
      var status = value < tmin ? '偏低' : (value > tmax ? '偏高' : '目标区间内');
      parts.push('<div>TSH 目标：' + escapeHtml(fmtNum(tmin, 2) + '–' + fmtNum(tmax, 2) + ' · ' + status) + '</div>');
    }
    if (lab.ultrasound_note) parts.push('<div>超声：' + escapeHtml(lab.ultrasound_note) + '</div>');
    if (lab.note) parts.push('<div>备注：' + escapeHtml(lab.note) + '</div>');
    parts.push('</div>');
    parts.push('<div class="pop-actions"><button type="button" class="btn btn-soft" data-lab-edit="' + lab.id + '">编辑</button><button type="button" class="btn btn-ghost" data-pop-close>关闭</button></div>');
    els.chartPopover.innerHTML = parts.join('');
    els.chartPopover.classList.remove('hidden');
    qsa('.chart-dot').forEach(function (dot) {
      dot.classList.toggle('selected', String(dot.getAttribute('data-lab-id')) === String(lab.id));
    });
  }

  function renderLabsList() {
    if (!els.labsList) return;
    var labs = state.labs.slice();
    if (!labs.length) {
      els.labsList.innerHTML = '<div class="empty-state">暂无化验记录，先新增一张化验单吧。</div>';
      if (els.labsCount) els.labsCount.textContent = '0 条记录';
      return;
    }
    var targetMin = state.settings ? Number(state.settings.tsh_target_min) : null;
    var targetMax = state.settings ? Number(state.settings.tsh_target_max) : null;
    var html = '';
    for (var i = 0; i < labs.length; i += 1) {
      var lab = labs[i];
      var tshClass = '';
      var tshNote = '';
      if (lab.tsh != null && isFinite(Number(lab.tsh)) && isFinite(targetMin) && isFinite(targetMax)) {
        if (Number(lab.tsh) < targetMin) { tshClass = ' is-low'; tshNote = '偏低'; }
        else if (Number(lab.tsh) > targetMax) { tshClass = ' is-high'; tshNote = '偏高'; }
        else { tshClass = ' is-ok'; tshNote = '目标区间'; }
      }
      html += '<article class="lab-item" data-lab-id="' + lab.id + '">';
      html += '<div class="lab-item-head">';
      html += '<div><span class="lab-date">' + escapeHtml(parseLongDate(lab.test_date)) + '</span>' + (lab.hospital ? '<span class="lab-hospital">' + escapeHtml(lab.hospital) + '</span>' : '') + '</div>';
      html += '<div class="lab-dose">' + escapeHtml(lab.dose_mcg == null ? '—' : lab.dose_mcg + ' μg') + (lab.dose_changed ? ' <span class="badge on">调药</span>' : '') + '</div>';
      html += '</div>';
      html += '<div class="lab-values">';
      html += valuePill('TSH', lab.tsh, 'mIU/L', tshClass, tshNote);
      html += valuePill('FT4', lab.ft4, 'pmol/L');
      html += valuePill('FT3', lab.ft3, 'pmol/L');
      html += valuePill('Tg', lab.tg, 'ng/mL');
      html += valuePill('TgAb', lab.tgab, 'IU/mL');
      html += '</div>';
      if (lab.ultrasound_note || lab.note) {
        html += '<div class="lab-note">' + (lab.ultrasound_note ? '<div>超声：' + escapeHtml(lab.ultrasound_note) + '</div>' : '') + (lab.note ? '<div>医嘱：' + escapeHtml(lab.note) + '</div>' : '') + '</div>';
      }
      html += '<div class="lab-item-actions"><button type="button" class="mini-btn" data-lab-edit="' + lab.id + '">编辑</button><button type="button" class="mini-btn danger" data-lab-delete="' + lab.id + '">删除</button></div>';
      html += '</article>';
    }
    els.labsList.innerHTML = html;
    if (els.labsCount) els.labsCount.textContent = labs.length + ' 条记录';
  }

  function valuePill(label, value, unit, className, note) {
    if (value == null || value === '') {
      return '<span class="lab-val"><b>' + escapeHtml(label) + '</b> —</span>';
    }
    return '<span class="lab-val' + (className || '') + '"><b>' + escapeHtml(label) + '</b> ' + escapeHtml(fmtNum(value, 2)) + ' ' + escapeHtml(unit) + (note ? ' <span class="val-note">' + escapeHtml(note) + '</span>' : '') + '</span>';
  }

  function renderSummary() {
    if (!els.summaryContent) return;
    var summary = state.summary || {};
    var settings = summary.settings || state.settings || {};
    var stats = summary.stats_30d || {};
    var latest = summary.latest_lab || null;
    var recent = summary.recent_labs || [];
    var html = [];
    html.push('<div class="summary-print-head"><h1>ThyroidCare 复诊速览</h1><p>' + escapeHtml(parseLongDate(todayIso())) + '</p></div>');
    html.push('<section class="card summary-card"><h3>基本信息 <span class="badge">医生速览</span></h3><div class="kv-grid">');
    html.push(kvItem('称呼', settings.patient_name || '—'));
    html.push(kvItem('手术日期', settings.surgery_date ? parseLongDate(settings.surgery_date) : '—'));
    html.push(kvItem('手术备注', settings.surgery_note || '—', true));
    html.push(kvItem('当前默认剂量', settings.default_dose_mcg == null ? '—' : settings.default_dose_mcg + ' μg'));
    html.push(kvItem('TSH 目标', (settings.tsh_target_min == null || settings.tsh_target_max == null) ? '—' : (fmtNum(settings.tsh_target_min, 2) + '–' + fmtNum(settings.tsh_target_max, 2) + ' mIU/L')));
    html.push(kvItem('下次复查', settings.next_checkup_date ? (parseLongDate(settings.next_checkup_date) + (summary.days_until_checkup != null ? ' · ' + daysUntilText(summary.days_until_checkup) : '')) : '—', true));
    html.push('</div></section>');

    html.push('<section class="card summary-card"><h3>近 30 天依从与状态 <span class="badge">' + escapeHtml(fmtPct(stats.adherence_rate)) + '</span></h3>');
    html.push('<div class="stat-grid">');
    html.push(statTile(stats.adherence_rate == null ? '—' : fmtPct(stats.adherence_rate), '打卡依从率'));
    html.push(statTile(stats.streak_days == null ? '—' : stats.streak_days + ' 天', '连续打卡'));
    html.push(statTile(stats.avg_sleep_hours == null ? '—' : fmtNum(stats.avg_sleep_hours, 1) + 'h', '平均睡眠'));
    html.push(statTile(stats.late_nights == null ? '—' : stats.late_nights + ' 次', '熬夜次数'));
    html.push(statTile(stats.avg_energy == null ? '—' : fmtNum(stats.avg_energy, 1), '平均精力'));
    html.push(statTile(stats.days_logged == null ? '—' : stats.days_logged + ' 天', '记录天数'));
    html.push('</div>');
    html.push('<div class="mood-line">' + formatMoodCounts(stats.mood_counts) + '</div>');
    html.push('</section>');

    html.push('<section class="card summary-card"><h3>近 6 次甲功</h3><div class="table-wrap"><table class="labs-table"><thead><tr><th>日期</th><th class="num">TSH</th><th class="num">FT4</th><th class="num">FT3</th><th class="num">Tg</th><th class="num">TgAb</th><th class="num">剂量</th></tr></thead><tbody>');
    if (!recent.length) {
      html.push('<tr><td colspan="7" class="empty-state">暂无甲功记录</td></tr>');
    } else {
      for (var i = 0; i < recent.length; i += 1) {
        var lab = recent[i];
        var tss = tShCell(lab, settings);
        html.push('<tr>');
        html.push('<td>' + escapeHtml(parseDateLabel(lab.test_date)) + '</td>');
        html.push('<td class="num ' + tss.cls + '">' + escapeHtml(tss.text) + '</td>');
        html.push('<td class="num">' + numCell(lab.ft4) + '</td>');
        html.push('<td class="num">' + numCell(lab.ft3) + '</td>');
        html.push('<td class="num">' + numCell(lab.tg) + '</td>');
        html.push('<td class="num">' + numCell(lab.tgab) + '</td>');
        html.push('<td class="num">' + escapeHtml(lab.dose_mcg == null ? '—' : lab.dose_mcg + 'μg') + (lab.dose_changed ? '<span class="cell-tag">调药</span>' : '') + '</td>');
        html.push('</tr>');
      }
    }
    html.push('</tbody></table></div>');
    html.push('<div class="table-legend"><span><i class="tl-ok"></i>目标区间</span><span><i class="tl-high"></i>偏高</span><span><i class="tl-low"></i>偏低</span></div>');
    html.push('</section>');

    html.push('<section class="card summary-card"><h3>近期超声与医嘱</h3>');
    if (latest) {
      html.push('<div class="kv-grid">');
      html.push(kvItem('最近一次化验', parseLongDate(latest.test_date)));
      html.push(kvItem('医院', latest.hospital || '—'));
      html.push(kvItem('超声备注', latest.ultrasound_note || '—', true));
      html.push(kvItem('医嘱 / 备注', latest.note || '—', true));
      html.push('</div>');
    } else {
      html.push('<div class="empty-state">暂无化验和超声备注</div>');
    }
    html.push('</section>');

    html.push('<div class="disclaimer">仅供个人记录与复诊参考，所有用药与剂量调整请严格遵医嘱。</div>');
    els.summaryContent.innerHTML = html.join('');
  }

  function kvItem(label, value, wide) {
    return '<div class="kv-item' + (wide ? ' kv-wide' : '') + '"><div class="kv-label">' + escapeHtml(label) + '</div><div class="kv-value">' + escapeHtml(value) + '</div></div>';
  }

  function statTile(value, label) {
    return '<div class="stat-tile"><div class="stat-value">' + escapeHtml(value) + '</div><div class="stat-label">' + escapeHtml(label) + '</div></div>';
  }

  function daysUntilText(days) {
    if (days == null) return '—';
    if (days === 0) return '今天';
    if (days > 0) return '还有 ' + days + ' 天';
    return '逾期 ' + Math.abs(days) + ' 天';
  }

  function numCell(value) {
    return value == null ? '—' : escapeHtml(fmtNum(value, 2));
  }

  function tShCell(lab, settings) {
    if (lab.tsh == null || !settings) return { text: '—', cls: '' };
    var v = Number(lab.tsh);
    var min = Number(settings.tsh_target_min);
    var max = Number(settings.tsh_target_max);
    if (v < min) return { text: fmtNum(v, 2) + ' 偏低', cls: 'val-low' };
    if (v > max) return { text: fmtNum(v, 2) + ' 偏高', cls: 'val-high' };
    return { text: fmtNum(v, 2) + ' 目标区间', cls: 'val-ok' };
  }

  function renderSettingsScreen() {
    if (!state.settings) return;
    fillSettingsForm(state.settings);
    updatePinSection();
  }

  function setActiveTab(tab) {
    qsa('.tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
    qsa('.view').forEach(function (view) {
      view.classList.toggle('active', view.id === 'view-' + tab);
    });
    closeAllPopovers();
    if (tab === 'summary') renderSummary();
    if (tab === 'labs') renderChart();
    if (tab === 'today') renderTodayView();
  }

  function openDayModal(date) {
    state.dayModalDate = date || todayIso();
    var base = getCheckinByDate(state.dayModalDate);
    var row = base ? JSON.parse(JSON.stringify(base)) : { date: state.dayModalDate, med_taken: false, med_time: '', med_dose_mcg: getSelectedDoseForToday(), sleep_hours: null, stayed_up_late: false, energy: null, mood: '', note: '' };
    state.dayModalData = row;
    if (els.dayModalTitle) els.dayModalTitle.textContent = parseLongDate(state.dayModalDate) + ' · 打卡编辑';
    if (els.dmMedTaken) setChecked(els.dmMedTaken, !!row.med_taken);
    if (els.dmMedTime) els.dmMedTime.value = row.med_time || '';
    if (els.dmMedDose) els.dmMedDose.value = row.med_dose_mcg == null ? (state.settings && state.settings.default_dose_mcg != null ? state.settings.default_dose_mcg : '') : row.med_dose_mcg;
    if (els.dmSleep) els.dmSleep.value = row.sleep_hours == null ? '' : row.sleep_hours;
    if (els.dmLate) setChecked(els.dmLate, !!row.stayed_up_late);
    if (els.dmNote) els.dmNote.value = row.note || '';
    if (els.dmDelete) els.dmDelete.classList.toggle('hidden', !getCheckinByDate(state.dayModalDate));
    if (els.dmError) {
      els.dmError.textContent = '';
      els.dmError.classList.add('hidden');
    }
    renderEnergyRow(els.dmEnergy, row.energy == null ? null : row.energy, handleDayEnergyPick);
    renderMoodRow(els.dmMood, row.mood || '', handleDayMoodPick);
    openModal('day-modal');
  }

  function collectDayModalPayload() {
    var medTaken = getChecked(els.dmMedTaken);
    var medTime = els.dmMedTime ? els.dmMedTime.value.trim() : '';
    var medDose = numOrNull(els.dmMedDose && els.dmMedDose.value);
    if (medTaken && !medTime && state.dayModalDate === todayIso()) medTime = currentTimeString();
    return {
      date: state.dayModalDate || todayIso(),
      med_taken: medTaken,
      med_time: medTaken ? medTime : '',
      med_dose_mcg: medTaken ? medDose : null,
      sleep_hours: numOrNull(els.dmSleep && els.dmSleep.value),
      stayed_up_late: getChecked(els.dmLate),
      energy: state.dayModalData && state.dayModalData.energy != null ? state.dayModalData.energy : null,
      mood: state.dayModalData && state.dayModalData.mood ? state.dayModalData.mood : '',
      note: els.dmNote ? els.dmNote.value.trim() : ''
    };
  }

  function currentTimeString() {
    var d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function saveDayModal() {
    var payload = collectDayModalPayload();
    withApi(function () {
      return store.saveCheckin(payload);
    }).then(function (saved) {
      if (!saved) return;
      closeModal('day-modal');
      showToast('打卡已保存');
      return reloadAllData();
    }).catch(function () {});
  }

  function deleteDayModal() {
    var date = state.dayModalDate;
    if (!date) return;
    withApi(function () {
      return store.deleteCheckin(date);
    }).then(function (result) {
      if (!result) return;
      closeModal('day-modal');
      showToast('打卡已删除');
      return reloadAllData();
    }).catch(function () {});
  }

  function openLabModal(labId) {
    state.labModalId = labId == null || labId === '' ? null : Number(labId);
    var lab = null;
    if (state.labModalId != null) {
      for (var i = 0; i < state.labs.length; i += 1) {
        if (Number(state.labs[i].id) === Number(state.labModalId)) { lab = state.labs[i]; break; }
      }
    }
    if (els.labModalTitle) els.labModalTitle.textContent = lab ? '编辑化验单' : '新增化验单';
    if (els.labId) els.labId.value = lab ? String(lab.id) : '';
    if (els.labDate) els.labDate.value = lab ? (lab.test_date || '') : todayIso();
    if (els.labHospital) els.labHospital.value = lab ? (lab.hospital || '') : '';
    if (els.labTsh) els.labTsh.value = lab && lab.tsh != null ? lab.tsh : '';
    if (els.labFt4) els.labFt4.value = lab && lab.ft4 != null ? lab.ft4 : '';
    if (els.labFt3) els.labFt3.value = lab && lab.ft3 != null ? lab.ft3 : '';
    if (els.labTg) els.labTg.value = lab && lab.tg != null ? lab.tg : '';
    if (els.labTgab) els.labTgab.value = lab && lab.tgab != null ? lab.tgab : '';
    if (els.labDose) els.labDose.value = lab && lab.dose_mcg != null ? lab.dose_mcg : (state.settings && state.settings.default_dose_mcg != null ? state.settings.default_dose_mcg : '');
    if (els.labDoseChanged) setChecked(els.labDoseChanged, !!(lab && lab.dose_changed));
    if (els.labUltrasound) els.labUltrasound.value = lab ? (lab.ultrasound_note || '') : '';
    if (els.labNote) els.labNote.value = lab ? (lab.note || '') : '';
    if (els.labDelete) els.labDelete.classList.toggle('hidden', !lab);
    if (els.labError) {
      els.labError.textContent = '';
      els.labError.classList.add('hidden');
    }
    openModal('lab-modal');
  }

  function collectLabPayload() {
    return {
      test_date: els.labDate ? els.labDate.value : '',
      hospital: els.labHospital ? els.labHospital.value.trim() : '',
      tsh: numOrNull(els.labTsh && els.labTsh.value),
      ft4: numOrNull(els.labFt4 && els.labFt4.value),
      ft3: numOrNull(els.labFt3 && els.labFt3.value),
      tg: numOrNull(els.labTg && els.labTg.value),
      tgab: numOrNull(els.labTgab && els.labTgab.value),
      dose_mcg: numOrNull(els.labDose && els.labDose.value),
      dose_changed: getChecked(els.labDoseChanged),
      ultrasound_note: els.labUltrasound ? els.labUltrasound.value.trim() : '',
      note: els.labNote ? els.labNote.value.trim() : ''
    };
  }

  function saveLabModal() {
    var payload = collectLabPayload();
    if (!payload.test_date) {
      showModalError(els.labError, '请先填写化验日期。');
      return;
    }
    var id = els.labId && els.labId.value ? Number(els.labId.value) : null;
    var action = id ? function () { return store.updateLab(id, payload); } : function () { return store.createLab(payload); };
    withApi(action).then(function (saved) {
      if (!saved) return;
      closeModal('lab-modal');
      showToast(id ? '化验单已更新' : '化验单已新增');
      return reloadAllData();
    }).catch(function () {});
  }

  function deleteLabModal() {
    var id = els.labId && els.labId.value ? Number(els.labId.value) : null;
    if (!id) return;
    withApi(function () { return store.deleteLab(id); }).then(function (result) {
      if (!result) return;
      closeModal('lab-modal');
      showToast('化验单已删除');
      return reloadAllData();
    }).catch(function () {});
  }

  function showModalError(el, text) {
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
  }

  function openPinModal(mode) {
    state.pinMode = mode || 'set';
    if (els.pinModalTitle) els.pinModalTitle.textContent = state.pinMode === 'disable' ? '关闭 PIN' : (state.auth && state.auth.pin_enabled ? '修改 PIN' : '设置 PIN');
    if (els.pinCurrentField) els.pinCurrentField.classList.toggle('hidden', state.pinMode === 'set');
    if (els.pinNewField) els.pinNewField.classList.toggle('hidden', false);
    if (els.pinConfirmField) els.pinConfirmField.classList.toggle('hidden', state.pinMode === 'disable');
    if (els.pinCurrent) els.pinCurrent.value = '';
    if (els.pinNew) els.pinNew.value = '';
    if (els.pinConfirm) els.pinConfirm.value = '';
    if (els.pinError) {
      els.pinError.textContent = '';
      els.pinError.classList.add('hidden');
    }
    if (els.pinNew) els.pinNew.placeholder = state.pinMode === 'disable' ? '留空即可关闭 PIN' : '建议 4-12 位数字';
    openModal('pin-modal');
    window.setTimeout(function () {
      if (els.pinCurrent && !els.pinCurrent.classList.contains('hidden')) els.pinCurrent.focus();
      else if (els.pinNew) els.pinNew.focus();
    }, 0);
  }

  function savePinModal() {
    var current = els.pinCurrent ? els.pinCurrent.value : '';
    var next = els.pinNew ? els.pinNew.value : '';
    var confirm = els.pinConfirm ? els.pinConfirm.value : '';
    if (state.pinMode !== 'disable' && next !== confirm) {
      showModalError(els.pinError, '两次输入的 PIN 不一致。');
      return;
    }
    if (state.pinMode === 'set' && !next) {
      showModalError(els.pinError, '请输入新的 PIN。');
      return;
    }
    if (state.pinMode === 'change' && !next) {
      showModalError(els.pinError, '请输入新的 PIN。');
      return;
    }
    if (state.pinMode === 'disable') next = '';
    withApi(function () {
      return store.setPin(state.pinMode === 'set' ? '' : current, next);
    }, true).then(function (result) {
      if (!result) return;
      state.auth = { pin_enabled: !!result.pin_enabled, authenticated: true };
      updatePinSection();
      if (!result.pin_enabled) hideLockOverlay();
      closeModal('pin-modal');
      showToast(next ? 'PIN 已保存' : 'PIN 已关闭');
      return reloadAllData();
    }).catch(function (err) {
      if (!err) return;
      if (err.status === 429) {
        showModalError(els.pinError, '操作过于频繁，请 ' + (err.retry_after != null ? err.retry_after : '稍后') + ' 秒后再试。');
        return;
      }
      if (err.code === 'invalid_current_pin') {
        showModalError(els.pinError, '当前 PIN 不正确。');
        return;
      }
      if (err.code) showModalError(els.pinError, 'PIN 保存失败。');
    });
  }

  function confirmAction(message, okText, danger) {
    if (!els.confirmModal) return Promise.resolve(false);
    if (els.confirmMessage) els.confirmMessage.textContent = message;
    if (els.confirmOk) els.confirmOk.textContent = okText || '确定';
    if (els.confirmOk) {
      els.confirmOk.className = 'btn ' + (danger ? 'btn-danger-soft' : 'btn-primary');
    }
    openModal('confirm-modal');
    return new Promise(function (resolve) {
      state.confirmResolver = resolve;
    });
  }

  function resolveConfirm(answer) {
    if (state.confirmResolver) {
      state.confirmResolver(!!answer);
      state.confirmResolver = null;
    }
    closeModal('confirm-modal');
  }

  function downloadText(filename, text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 0);
  }

  function importFileAsText(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('文件读取失败')); };
      reader.readAsText(file, 'utf-8');
    });
  }

  function exportJson() {
    withApi(function () { return store.exportJson(); }).then(function (text) {
      if (!text) return;
      downloadText('thyroidcare-backup.json', text);
      showToast('JSON 已导出');
    }).catch(function () {});
  }

  function exportCsv(type) {
    withApi(function () { return store.exportCsv(type); }).then(function (text) {
      if (!text) return;
      downloadText('thyroidcare-' + type + '.csv', text);
      showToast(type === 'labs' ? '化验 CSV 已导出' : '打卡 CSV 已导出');
    }).catch(function () {});
  }

  function importJsonText(text) {
    var obj = null;
    try { obj = JSON.parse(text); } catch (err) { obj = null; }
    if (!obj) {
      showToast('JSON 格式无效', true);
      return;
    }
    withApi(function () { return store.importJson(obj, false); }).then(function (stats) {
      if (!stats) return;
      showToast('JSON 导入完成');
      return reloadAllData();
    }).catch(function () {});
  }

  function importCsvText(type, text) {
    withApi(function () { return store.importCsv(type, text); }).then(function (stats) {
      if (!stats) return;
      showToast(type === 'labs' ? '化验 CSV 导入完成' : '打卡 CSV 导入完成');
      return reloadAllData();
    }).catch(function () {});
  }

  function openFilePicker(input) {
    if (input) input.click();
  }

  function bindEvents() {
    if (els.themeToggle) {
      els.themeToggle.addEventListener('click', function () {
        var next = state.currentTheme === 'dark' ? 'light' : 'dark';
        state.themePersist = next;
        persistThemePreference(next, true);
        showToast(next === 'dark' ? '已切换深色主题' : '已切换浅色主题');
      });
    }

    qsa('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setActiveTab(btn.getAttribute('data-tab'));
      });
    });

    if (els.btnMedTake) {
      els.btnMedTake.addEventListener('click', function () {
        if (els.btnMedTake.disabled) return;
        takeTodayMedication();
      });
    }
    if (els.btnMedUndo) {
      els.btnMedUndo.addEventListener('click', function () {
        undoTodayMedication();
      });
    }

    if (els.doseChips) {
      els.doseChips.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-dose]');
        if (!btn) return;
        state.selectedDose = Number(btn.getAttribute('data-dose'));
        renderDoseChips(state.selectedDose);
      });
    }

    qsa('.step-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = $(btn.getAttribute('data-step-target'));
        if (!target) return;
        var step = Number(btn.getAttribute('data-step')) || 0;
        var cur = numOrNull(target.value);
        if (cur == null) cur = 0;
        var next = Math.max(0, Math.min(24, Math.round((cur + step) * 2) / 2));
        target.value = String(next).replace(/\.0$/, '');
      });
    });

    if (els.todayLate) {
      els.todayLate.addEventListener('click', function () {
        setChecked(els.todayLate, !getChecked(els.todayLate));
      });
    }
    if (els.dmMedTaken) {
      els.dmMedTaken.addEventListener('click', function () {
        setChecked(els.dmMedTaken, !getChecked(els.dmMedTaken));
      });
    }
    if (els.dmLate) {
      els.dmLate.addEventListener('click', function () {
        setChecked(els.dmLate, !getChecked(els.dmLate));
      });
    }
    if (els.labDoseChanged) {
      els.labDoseChanged.addEventListener('click', function () {
        setChecked(els.labDoseChanged, !getChecked(els.labDoseChanged));
      });
    }

    if (els.todayEnergy) {
      renderEnergyRow(els.todayEnergy, null, handleTodayEnergyPick);
    }
    if (els.todayMood) {
      renderMoodRow(els.todayMood, '', handleTodayMoodPick);
    }

    if (els.btnSaveToday) {
      els.btnSaveToday.addEventListener('click', saveTodayState);
    }

    if (els.dotGrid) {
      els.dotGrid.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-date]');
        if (!btn) return;
        openDayModal(btn.getAttribute('data-date'));
      });
    }

    if (els.checkupCard) {
      els.checkupCard.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-go-tab="settings"]');
        if (btn) setActiveTab('settings');
      });
    }

    if (els.btnAddLab) {
      els.btnAddLab.addEventListener('click', function () { openLabModal(null); });
    }

    if (els.metricTabs) {
      els.metricTabs.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-metric]');
        if (!btn) return;
        state.selectedMetric = btn.getAttribute('data-metric');
        renderChart();
      });
    }

    if (els.chartSvg) {
      els.chartSvg.addEventListener('click', function (e) {
        var hit = e.target.closest('[data-lab-id]');
        if (hit) {
          renderChartPopover(hit.getAttribute('data-lab-id'));
          return;
        }
        closeAllPopovers();
      });
    }
    if (els.chartPopover) {
      els.chartPopover.addEventListener('click', function (e) {
        var edit = e.target.closest('[data-lab-edit]');
        if (edit) {
          openLabModal(edit.getAttribute('data-lab-edit'));
          return;
        }
        if (e.target.closest('[data-pop-close]')) closeAllPopovers();
      });
    }

    if (els.labsList) {
      els.labsList.addEventListener('click', function (e) {
        var edit = e.target.closest('[data-lab-edit]');
        if (edit) {
          openLabModal(edit.getAttribute('data-lab-edit'));
          return;
        }
        var del = e.target.closest('[data-lab-delete]');
        if (del) {
          e.stopPropagation();
          openLabModal(del.getAttribute('data-lab-delete'));
          return;
        }
        var item = e.target.closest('[data-lab-id]');
        if (item) openLabModal(item.getAttribute('data-lab-id'));
      });
    }

    if (els.btnPrint) {
      els.btnPrint.addEventListener('click', function () {
        window.print();
      });
    }

    if (els.settingsForm) {
      els.settingsForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var payload = buildSettingsPayloadFromForm();
        saveSettingsToStore(payload, { quiet: false });
      });
    }

    if (els.btnPinEdit) {
      els.btnPinEdit.addEventListener('click', function () {
        if (state.mode !== 'server') return;
        openPinModal(state.auth && state.auth.pin_enabled ? 'change' : 'set');
      });
    }
    if (els.btnPinDisable) {
      els.btnPinDisable.addEventListener('click', function () {
        if (state.mode !== 'server' || !(state.auth && state.auth.pin_enabled)) return;
        openPinModal('disable');
      });
    }
    if (els.btnLockNow) {
      els.btnLockNow.addEventListener('click', function () {
        if (state.mode !== 'server' || !(state.auth && state.auth.pin_enabled)) return;
        withApi(function () { return store.logout(); }).then(function (result) {
          if (!result) return;
          state.auth = { pin_enabled: true, authenticated: false };
          updatePinSection();
          showLockOverlay('已锁定，请重新输入 PIN 解锁。');
        }).catch(function () {});
      });
    }

    if (els.btnExportJson) els.btnExportJson.addEventListener('click', exportJson);
    if (els.btnImportJson) els.btnImportJson.addEventListener('click', function () { openFilePicker(els.fileJson); });
    if (els.btnExportCsvLabs) els.btnExportCsvLabs.addEventListener('click', function () { exportCsv('labs'); });
    if (els.btnImportCsvLabs) els.btnImportCsvLabs.addEventListener('click', function () { openFilePicker(els.fileCsvLabs); });
    if (els.btnExportCsvCheckins) els.btnExportCsvCheckins.addEventListener('click', function () { exportCsv('checkins'); });
    if (els.btnImportCsvCheckins) els.btnImportCsvCheckins.addEventListener('click', function () { openFilePicker(els.fileCsvCheckins); });

    if (els.fileJson) {
      els.fileJson.addEventListener('change', function () {
        var file = els.fileJson.files && els.fileJson.files[0];
        els.fileJson.value = '';
        if (!file) return;
        importFileAsText(file).then(importJsonText).catch(function () { showToast('文件读取失败', true); });
      });
    }
    if (els.fileCsvLabs) {
      els.fileCsvLabs.addEventListener('change', function () {
        var file = els.fileCsvLabs.files && els.fileCsvLabs.files[0];
        els.fileCsvLabs.value = '';
        if (!file) return;
        importFileAsText(file).then(function (text) { importCsvText('labs', text); }).catch(function () { showToast('文件读取失败', true); });
      });
    }
    if (els.fileCsvCheckins) {
      els.fileCsvCheckins.addEventListener('change', function () {
        var file = els.fileCsvCheckins.files && els.fileCsvCheckins.files[0];
        els.fileCsvCheckins.value = '';
        if (!file) return;
        importFileAsText(file).then(function (text) { importCsvText('checkins', text); }).catch(function () { showToast('文件读取失败', true); });
      });
    }

    if (els.btnLoadSample) {
      els.btnLoadSample.addEventListener('click', function () {
        confirmAction('将载入一份示例打卡与化验数据，当前已有的记录不会被清空。是否继续？', '载入示例', false).then(function (ok) {
          if (!ok) return;
          withApi(function () { return store.loadSampleData(); }).then(function (result) {
            if (!result) return;
            showToast('示例数据已载入');
            return reloadAllData();
          }).catch(function () {});
        });
      });
    }
    if (els.btnClearData) {
      els.btnClearData.addEventListener('click', function () {
        confirmAction('将清空全部打卡与化验记录，但保留设置。该操作不可恢复，是否继续？', '清空数据', true).then(function (ok) {
          if (!ok) return;
          withApi(function () { return store.clearAllData(); }).then(function (result) {
            if (!result) return;
            showToast('数据已清空');
            return reloadAllData();
          }).catch(function () {});
        });
      });
    }

    qsa('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close'));
      });
    });

    if (els.confirmCancel) els.confirmCancel.addEventListener('click', function () { resolveConfirm(false); });
    if (els.confirmOk) els.confirmOk.addEventListener('click', function () { resolveConfirm(true); });

    if (els.lockSubmit) els.lockSubmit.addEventListener('click', unlockWithPin);
    if (els.lockPin) {
      els.lockPin.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') unlockWithPin();
      });
    }

    if (els.dmDelete) els.dmDelete.addEventListener('click', function () {
      confirmAction('确定删除这条单日打卡记录吗？此操作不可恢复。', '删除打卡', true).then(function (ok) {
        if (!ok) return;
        deleteDayModal();
      });
    });
    if (els.dmSave) els.dmSave.addEventListener('click', saveDayModal);
    if (els.labDelete) els.labDelete.addEventListener('click', function () {
      confirmAction('确定删除这条化验单吗？此操作不可恢复。', '删除化验单', true).then(function (ok) {
        if (!ok) return;
        deleteLabModal();
      });
    });
    if (els.labSave) els.labSave.addEventListener('click', saveLabModal);
    if (els.pinSave) els.pinSave.addEventListener('click', savePinModal);

    if (els.dayModal) els.dayModal.addEventListener('click', function (e) {
      if (e.target === els.dayModal) closeModal('day-modal');
    });
    if (els.labModal) els.labModal.addEventListener('click', function (e) {
      if (e.target === els.labModal) closeModal('lab-modal');
    });
    if (els.pinModal) els.pinModal.addEventListener('click', function (e) {
      if (e.target === els.pinModal) closeModal('pin-modal');
    });
    if (els.confirmModal) els.confirmModal.addEventListener('click', function (e) {
      if (e.target === els.confirmModal) resolveConfirm(false);
    });
    if (els.lockOverlay) els.lockOverlay.addEventListener('click', function (e) {
      if (e.target === els.lockOverlay && state.auth && !state.auth.authenticated) {
        if (els.lockPin) els.lockPin.focus();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeAllPopovers();
        if (!els.dayModal.classList.contains('hidden')) closeModal('day-modal');
        else if (!els.labModal.classList.contains('hidden')) closeModal('lab-modal');
        else if (!els.pinModal.classList.contains('hidden')) closeModal('pin-modal');
        else if (!els.confirmModal.classList.contains('hidden')) resolveConfirm(false);
      }
    });
  }

  function currentDateTimeHint() {
    var d = new Date();
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  function saveTodayState() {
    var todayRow = getTodayRecord() || { date: todayIso() };
    var payload = {
      date: todayIso(),
      med_taken: !!todayRow.med_taken,
      med_time: todayRow.med_time || '',
      med_dose_mcg: todayRow.med_dose_mcg == null ? getSelectedDoseForToday() : todayRow.med_dose_mcg,
      sleep_hours: numOrNull(els.todaySleep && els.todaySleep.value),
      stayed_up_late: getChecked(els.todayLate),
      energy: state.todayEnergy != null ? state.todayEnergy : todayRow.energy,
      mood: state.todayMood != null ? state.todayMood : todayRow.mood,
      note: els.todayNote ? els.todayNote.value.trim() : ''
    };
    withApi(function () { return store.saveCheckin(payload); }).then(function (saved) {
      if (!saved) return;
      state.todayEnergy = null;
      state.todayMood = null;
      showToast('今日状态已保存');
      return reloadAllData();
    }).catch(function () {});
  }

  function takeTodayMedication() {
    var nowTime = currentTimeString();
    var dose = getSelectedDoseForToday();
    var todayRow = getTodayRecord() || { date: todayIso() };
    var payload = {
      date: todayIso(),
      med_taken: true,
      med_time: nowTime,
      med_dose_mcg: dose,
      sleep_hours: todayRow.sleep_hours == null ? numOrNull(els.todaySleep && els.todaySleep.value) : todayRow.sleep_hours,
      stayed_up_late: getChecked(els.todayLate),
      energy: state.todayEnergy != null ? state.todayEnergy : todayRow.energy,
      mood: state.todayMood != null ? state.todayMood : todayRow.mood,
      note: els.todayNote ? els.todayNote.value.trim() : (todayRow.note || '')
    };
    withApi(function () { return store.saveCheckin(payload); }).then(function (saved) {
      if (!saved) return;
      showToast('今日已打卡');
      return reloadAllData();
    }).catch(function () {});
  }

  function undoTodayMedication() {
    var todayRow = getTodayRecord() || { date: todayIso() };
    var payload = {
      date: todayIso(),
      med_taken: false,
      med_time: '',
      med_dose_mcg: null,
      sleep_hours: todayRow.sleep_hours == null ? numOrNull(els.todaySleep && els.todaySleep.value) : todayRow.sleep_hours,
      stayed_up_late: getChecked(els.todayLate),
      energy: state.todayEnergy != null ? state.todayEnergy : todayRow.energy,
      mood: state.todayMood != null ? state.todayMood : todayRow.mood,
      note: els.todayNote ? els.todayNote.value.trim() : (todayRow.note || '')
    };
    withApi(function () { return store.saveCheckin(payload); }).then(function (saved) {
      if (!saved) return;
      showToast('已撤销今日打卡');
      return reloadAllData();
    }).catch(function () {});
  }

  function unlockWithPin() {
    var pin = els.lockPin ? els.lockPin.value.trim() : '';
    if (!pin) {
      if (els.lockError) {
        els.lockError.textContent = '请输入 PIN。';
        els.lockError.classList.remove('hidden');
      }
      return;
    }
    if (els.lockError) els.lockError.classList.add('hidden');
    withApi(function () { return store.login(pin); }, true).then(function (result) {
      if (!result) return;
      state.auth = { pin_enabled: true, authenticated: true };
      hideLockOverlay();
      if (els.lockPin) els.lockPin.value = '';
      showToast('已解锁');
      return reloadAllData();
    }).catch(function (err) {
      if (els.lockError) {
        if (err && err.status === 429) {
          els.lockError.textContent = '尝试过于频繁，请 ' + (err.retry_after != null ? err.retry_after : '稍后') + ' 秒后再试。';
        } else if (err && err.code === 'invalid_pin') {
          els.lockError.textContent = 'PIN 不正确，请重试。';
        } else {
          els.lockError.textContent = '解锁失败，请稍后再试。';
        }
        els.lockError.classList.remove('hidden');
      }
    });
  }

  function updateTimerLoop() {
    if (state.dataReady) renderTimers(getTodayRecord());
  }

  function startTimerLoop() {
    if (state.timerHandle) window.clearInterval(state.timerHandle);
    state.timerHandle = window.setInterval(updateTimerLoop, 1000);
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      navigator.serviceWorker.register('sw.js').catch(function () { return undefined; });
    } catch (err) {
      return;
    }
  }

  function updateAuthStateFromStatus(status) {
    state.auth = status || { pin_enabled: false, authenticated: true };
    updatePinSection();
  }

  function renderAllStatic() {
    updateModeBadges();
    renderSettingsScreen();
    renderTodayView();
    renderChart();
    renderLabsList();
    renderSummary();
  }

  function loadAuthStatus() {
    return withApi(function () { return store.getAuthStatus(); }, true).then(function (auth) {
      if (auth) updateAuthStateFromStatus(auth);
      if (auth && auth.pin_enabled && !auth.authenticated) {
        showLockOverlay('ThyroidCare 已启用 PIN 访问锁');
      } else {
        hideLockOverlay();
      }
      return auth;
    });
  }

  function loadDataBundle() {
    return Promise.all([
      withApi(function () { return store.getSettings(); }),
      withApi(function () { return store.listCheckins(90); }),
      withApi(function () { return store.listLabs(); }),
      withApi(function () { return store.getSummary(); })
    ]).then(function (results) {
      if (!results[0] || !results[1] || !results[2] || !results[3]) return null;
      state.settings = results[0];
      state.checkins = Array.isArray(results[1]) ? results[1] : [];
      state.labs = Array.isArray(results[2]) ? results[2] : [];
      state.summary = results[3] || null;
      state.dataReady = true;
      if (!state.themePersist && state.settings && THEMES[state.settings.theme]) {
        state.themePersist = state.settings.theme;
      }
      updateThemeFromSettings(state.settings);
      updateModeBadges();
      updatePinSection();
      fillSettingsForm(state.settings);
      ensureTodaySelectionState();
      renderAllStatic();
      startTimerLoop();
      return true;
    });
  }

  function reloadAllData() {
    if (state.auth && state.auth.pin_enabled && !state.auth.authenticated) {
      showLockOverlay('请先解锁后再继续。');
      return Promise.resolve(false);
    }
    return loadDataBundle().then(function (ok) {
      if (ok) {
        setActiveTab(document.querySelector('.tab-btn.active') ? document.querySelector('.tab-btn.active').getAttribute('data-tab') : 'today');
      }
      return ok;
    });
  }

  function initEls() {
    els.modeBadge = $('mode-badge');
    els.themeToggle = $('theme-toggle');
    els.settingsModeInfo = $('settings-mode-info');
    els.todayDateLabel = $('today-date-label');
    els.todayGreeting = $('today-greeting');
    els.streakPill = $('streak-pill');
    els.medStatusText = $('med-status-text');
    els.btnMedTake = $('btn-med-take');
    els.btnMedUndo = $('btn-med-undo');
    els.doseChips = $('dose-chips');
    els.timers = $('timers');
    els.dotGrid = $('dot-grid');
    els.checkupCard = $('checkup-card');
    els.todayRecordHint = $('today-record-hint');
    els.todaySleep = $('today-sleep');
    els.todayLate = $('today-late');
    els.todayEnergy = $('today-energy');
    els.todayMood = $('today-mood');
    els.todayNote = $('today-note');
    els.btnSaveToday = $('btn-save-today');
    els.metricTabs = $('metric-tabs');
    els.chartSvg = $('chart-svg');
    els.chartPopover = $('chart-popover');
    els.chartSub = $('chart-sub');
    els.labsList = $('labs-list');
    els.labsCount = $('labs-count');
    els.summaryContent = $('summary-content');
    els.btnPrint = $('btn-print');
    els.btnAddLab = $('btn-add-lab');
    els.settingsForm = $('settings-form');
    els.setPatientName = $('set-patient-name');
    els.setSurgeryDate = $('set-surgery-date');
    els.setDefaultDose = $('set-default-dose');
    els.setSurgeryNote = $('set-surgery-note');
    els.setTshMin = $('set-tsh-min');
    els.setTshMax = $('set-tsh-max');
    els.setNextCheckup = $('set-next-checkup');
    els.setNextCheckupNote = $('set-next-checkup-note');
    els.btnSaveSettings = $('btn-save-settings');
    els.pinSection = $('pin-section');
    els.pinStatus = $('pin-status');
    els.pinDesc = $('pin-desc');
    els.btnPinEdit = $('btn-pin-edit');
    els.btnPinDisable = $('btn-pin-disable');
    els.btnLockNow = $('btn-lock-now');
    els.btnExportJson = $('btn-export-json');
    els.btnImportJson = $('btn-import-json');
    els.btnExportCsvLabs = $('btn-export-csv-labs');
    els.btnImportCsvLabs = $('btn-import-csv-labs');
    els.btnExportCsvCheckins = $('btn-export-csv-checkins');
    els.btnImportCsvCheckins = $('btn-import-csv-checkins');
    els.btnLoadSample = $('btn-load-sample');
    els.btnClearData = $('btn-clear-data');
    els.fileJson = $('file-json');
    els.fileCsvLabs = $('file-csv-labs');
    els.fileCsvCheckins = $('file-csv-checkins');
    els.lockOverlay = $('lock-overlay');
    els.lockPin = $('lock-pin');
    els.lockError = $('lock-error');
    els.lockSubmit = $('lock-submit');
    els.dayModal = $('day-modal');
    els.dayModalTitle = $('day-modal-title');
    els.dmMedTaken = $('dm-med-taken');
    els.dmMedTime = $('dm-med-time');
    els.dmMedDose = $('dm-med-dose');
    els.dmSleep = $('dm-sleep');
    els.dmLate = $('dm-late');
    els.dmEnergy = $('dm-energy');
    els.dmMood = $('dm-mood');
    els.dmNote = $('dm-note');
    els.dmError = $('dm-error');
    els.dmDelete = $('dm-delete');
    els.dmSave = $('dm-save');
    els.labModal = $('lab-modal');
    els.labModalTitle = $('lab-modal-title');
    els.labId = $('lab-id');
    els.labDate = $('lab-date');
    els.labHospital = $('lab-hospital');
    els.labTsh = $('lab-tsh');
    els.labFt4 = $('lab-ft4');
    els.labFt3 = $('lab-ft3');
    els.labTg = $('lab-tg');
    els.labTgab = $('lab-tgab');
    els.labDose = $('lab-dose');
    els.labDoseChanged = $('lab-dose-changed');
    els.labUltrasound = $('lab-ultrasound');
    els.labNote = $('lab-note');
    els.labError = $('lab-error');
    els.labDelete = $('lab-delete');
    els.labSave = $('lab-save');
    els.pinModal = $('pin-modal');
    els.pinModalTitle = $('pin-modal-title');
    els.pinCurrentField = $('pin-current-field');
    els.pinCurrent = $('pin-current');
    els.pinNewField = $('pin-new-field');
    els.pinNew = $('pin-new');
    els.pinConfirmField = $('pin-confirm-field');
    els.pinConfirm = $('pin-confirm');
    els.pinError = $('pin-error');
    els.pinSave = $('pin-save');
    els.confirmModal = $('confirm-modal');
    els.confirmMessage = $('confirm-message');
    els.confirmCancel = $('confirm-cancel');
    els.confirmOk = $('confirm-ok');
    els.toast = $('toast');
  }

  async function bootstrap() {
    initEls();
    applyTheme(initialThemePreference());
    bindEvents();
    updateModeBadges();
    updatePinSection();
    renderChart();
    renderLabsList();
    renderSummary();
    renderTodayView();
    try {
      await store.init();
      state.mode = await store.getMode();
      updateModeBadges();
      registerServiceWorker();
      var auth = await loadAuthStatus();
      if (auth && auth.pin_enabled && !auth.authenticated) {
        return;
      }
      await loadDataBundle();
    } catch (err) {
      if (isUnauthorized(err)) {
        handleUnauthorized();
      } else {
        showToast('初始化失败，请稍后重试', true);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window, document);
