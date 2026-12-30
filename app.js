(() => {
  const STORE_KEY = 'rm_mobile_pro_v2';
  const THEME_KEY = 'rm_mobile_theme_v2';
  const ARABIC_MONTHS = ['','يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  let DEFAULT_CATEGORIES = [];
  let SEED_PERIODS = [];

  const ROLE_PERMS = {
    admin: ['read', 'write', 'delete', 'import', 'users', 'structure'],
    accountant: ['read', 'write', 'delete', 'import', 'structure'],
    data_entry: ['read', 'write', 'import'],
    viewer: ['read'],
  };
  const ROLE_LABELS = { admin: 'مدير النظام', accountant: 'محاسب رئيسي', data_entry: 'مدخل بيانات', viewer: 'متخذ قرار' };
  const SEC_LABELS = { main: 'مركز صيانة', procurement: 'مشتريات خاصة', admin_extra: 'بدلات وإدارة عامة' };
  const TAB_TITLES = {
    home: 'الرئيسية والملخص الذكي',
    ledger: 'كشف العهد والمصروفات والإنتاج',
    entry: 'إدخال المصروفات (جماعي في الجدول / منفرد / إنتاج)',
    sms: 'تفريغ رسائل SMS الذكي (المدير المالي)',
    analytics: 'المقارنات والرسوم البيانية وعرض المركز',
    more: 'التقارير والاستيراد وإدارة النظام',
    reports: 'التقارير الدورية والطباعة',
    importer: 'استيراد ملفات Excel / Word / PDF',
    sync: 'تصدير وإرسال واستيراد قاعدة البيانات',
    structure: 'إدارة المراكز والفترات والبنود',
    users: 'المستخدمون والصلاحيات وسجل التدقيق',
    settings: 'إعدادات التطبيق وإدارة البيانات',
  };

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'h_' + (h >>> 0).toString(16);
  }

  function injectSeedPeriod(targetDb, sp, replaceExisting = false) {
    const catByKey = Object.fromEntries(targetDb.categories.map(c => [c.key, c]));
    let existing = targetDb.periods.find(p => p.year === sp.year && p.month === sp.month);
    let periodId;
    if (existing && replaceExisting) {
      periodId = existing.id;
      existing.disbursed = sp.disbursed;
      existing.dieselPrice = sp.dieselPrice;
      existing.notes = sp.notes;
      // Cancel/delete all previous disbursements for this period (preserving production records)
      targetDb.transactions = targetDb.transactions.filter(t => t.periodId !== periodId);
    } else if (existing) {
      return;
    } else {
      periodId = targetDb.periods.some(p => p.id === sp.id) ? targetDb.nextId++ : sp.id;
      targetDb.periods.push({
        id: periodId, year: sp.year, month: sp.month, label: sp.label,
        disbursed: sp.disbursed, dieselPrice: sp.dieselPrice, notes: sp.notes
      });
      targetDb.periods.sort((a, b) => (b.year - a.year) || (b.month - a.month));
    }
    const ym = `${sp.year}-${String(sp.month).padStart(2, '0')}`;

    sp.rows.forEach((row, idx) => {
      const center = targetDb.centers[idx] || targetDb.centers.find(c => c.name === row[1]);
      if (!center) return;
      for (const [k, parts] of Object.entries(row[3])) {
        const cat = catByKey[k];
        if (!cat) continue;
        parts.forEach((amt, pIdx) => {
          const day = String(Math.min(28, 1 + Math.floor((pIdx * 26) / Math.max(1, parts.length)))).padStart(2, '0');
          const hr = String(8 + (pIdx % 8)).padStart(2, '0');
          const isNeg = Number(amt) < 0;
          const desc = isNeg
            ? `تسوية / استقطاع رقم ${pIdx + 1} — ${cat.name} (${sp.label})`
            : (parts.length > 1
              ? `دفعة ${pIdx + 1} من ${parts.length} — ${cat.name} (${sp.label})`
              : `${cat.name} — كشف ${sp.label}`);
          targetDb.transactions.push({
            id: targetDb.nextId++, periodId, centerId: center.id, catKey: k, amount: amt,
            date: `${ym}-${day}`, time: `${hr}:00`, desc,
            ref: `${sp.refPrefix}-${row[0]}-${pIdx + 1}`,
            user: 'مدير النظام العام'
          });
        });
      }
    });
    targetDb.appliedPeriodRevs = targetDb.appliedPeriodRevs || [];
    const revTag = `period_${sp.year}_${sp.month}_r${sp.rev || 1}`;
    if (!targetDb.appliedPeriodRevs.includes(revTag)) targetDb.appliedPeriodRevs.push(revTag);
  }

  function upsertProduction(targetDb, { periodId, centerId, amount, qty = 0, unit = 'م²', date, time, desc, user, silent = false }) {
    const prev = targetDb.productions.filter(x => x.periodId === periodId && x.centerId === centerId);
    const prevSum = prev.reduce((s, x) => s + Number(x.amount || 0), 0);
    // Cancel/delete any previous production for the same center & same month before saving the new cumulative production
    targetDb.productions = targetDb.productions.filter(x => !(x.periodId === periodId && x.centerId === centerId));
    if (Number(amount) !== 0) {
      targetDb.productions.unshift({
        id: targetDb.nextId++,
        periodId,
        centerId,
        amount: Number(amount),
        qty: Number(qty || 0),
        unit: unit || 'م²',
        date: date || today(),
        time: time || nowTime(),
        desc: desc || `الإنتاج إلى تاريخ ${date || today()}`,
        user: user || (ui.user ? ui.user.name : 'مدير النظام العام')
      });
    }
    if (!silent) {
      const cName = targetDb.centers.find(c => c.id === centerId)?.name || `#${centerId}`;
      const pLbl = targetDb.periods.find(p => p.id === periodId)?.label || '';
      const msg = prev.length > 0
        ? `استبدال إنتاج ${cName} (${pLbl}): إلغاء السابق (${fmt(prevSum)}) وحفظ الجديد إلى تاريخ ${date || today()} (${fmt(amount)} ر.ي)`
        : `تسجيل إنتاج ${cName} (${pLbl}) إلى تاريخ ${date || today()} بمبلغ ${fmt(amount)} ر.ي`;
      targetDb.audit.unshift({ time: nowStamp(), user: user || (ui.user ? ui.user.name : 'النظام'), action: msg });
      if (targetDb.audit.length > 150) targetDb.audit.length = 150;
    }
    return prev.length > 0;
  }

  function injectSeedProductions(targetDb, seedProds) {
    if (!Array.isArray(seedProds) || !seedProds.length) return false;
    let changed = false;
    for (const batch of seedProds) {
      const p = targetDb.periods.find(x => x.year === batch.year && x.month === batch.month);
      if (!p) continue;
      // Only seed/upgrade if this exact asOfDate + rev batch hasn't been applied yet
      const tag = `prod_${batch.year}_${batch.month}_${batch.asOfDate}_r${batch.rev || 1}`;
      if (targetDb.appliedProdBatches && targetDb.appliedProdBatches.includes(tag)) continue;
      for (const item of batch.items) {
        const center = targetDb.centers.find(c => c.name === item.centerName) || targetDb.centers.find(c => String(c.code) === String(item.code));
        if (!center) continue;
        upsertProduction(targetDb, {
          periodId: p.id,
          centerId: center.id,
          amount: item.total,
          qty: 0,
          unit: 'ر.ي',
          date: batch.asOfDate,
          time: '12:00',
          desc: item.desc,
          user: 'مدير النظام العام',
          silent: true
        });
      }
      targetDb.appliedProdBatches = targetDb.appliedProdBatches || [];
      targetDb.appliedProdBatches.push(tag);
      targetDb.audit.unshift({
        time: nowStamp(),
        user: 'النظام',
        action: `تفريغ كشف الإنتاج إلى تاريخ ${batch.asOfDate} لشهر ${p.label} (${fmt(batch.grandTotal)} ر.ي — ${batch.items.length} مركزاً، مع إلغاء أي إنتاج سابق لنفس الشهر)`
      });
      changed = true;
    }
    return changed;
  }

  function createInitialDb() {
    const selfKeys = ['مأرب', 'سيئون', 'المهرة', 'المكلا', 'لحج', 'شبوة'];
    const baseRows = SEED_PERIODS[0].rows;
    const centers = baseRows.map((row, idx) => ({
      id: idx + 1,
      code: row[0],
      name: row[1],
      section: row[2] === 'a' ? 'admin_extra' : (row[2] === 'p' ? 'procurement' : 'main'),
      policy: selfKeys.some(k => row[1].includes(k)) ? 'self' : 'central',
      desc: ''
    }));

    const fresh = {
      nextId: 100,
      periods: [],
      centers,
      categories: JSON.parse(JSON.stringify(DEFAULT_CATEGORIES)),
      transactions: [],
      productions: [],
      appliedProdBatches: [],
      appliedPeriodRevs: [],
      deletedPeriodKeys: [],
      userWiped: false,
      settings: {
        orgName: 'المؤسسة العامة للطرق والجسور',
        deptName: 'الإدارة العامة لصيانة الطرق',
        currency: 'ر.ي',
        dieselPrice: 475,
        defaultLedgerMode: 'auto',
        showSupp: true
      },
      smsSettings: {
        directorPhones: '',
        scanAllOutgoing: false,
        includeInbox: true,
        autoScan: true,
        autoApprove100: false,
        lookbackDays: 30,
        lastScanMs: 0,
        customRules: []
      },
      smsQueue: [],
      smsProcessedIds: [],
      smsHistory: [],
      users: [
        { id: 1, username: 'admin', name: 'مدير النظام العام', role: 'admin', passHash: 'h_ffe34406', active: true, phone: '' },
        { id: 2, username: 'accountant', name: 'المحاسب الرئيسي', role: 'accountant', passHash: 'h_199568c4', active: true, phone: '' },
        { id: 3, username: 'director', name: 'متخذ القرار (الإدارة العليا)', role: 'viewer', passHash: 'h_9a3c886', active: true, phone: '' },
      ],
      audit: [{ time: nowStamp(), user: 'النظام', action: 'تهيئة النظام وتفريغ مصروفات الربع الرابع 2026 (ديسمبر المحدّث: المحدّث ر.ي) والإنتاج (يونيو–ديسمبر) بدقة 100%' }]
    };
    for (const sp of SEED_PERIODS) injectSeedPeriod(fresh, sp);
    if (window.RM_SEED && window.RM_SEED.SEED_PRODUCTIONS) {
      injectSeedProductions(fresh, window.RM_SEED.SEED_PRODUCTIONS);
    }
    return fresh;
  }

  function migrateDb(targetDb) {
    let changed = false;
    if (!Array.isArray(targetDb.productions)) { targetDb.productions = []; changed = true; }
    if (!Array.isArray(targetDb.appliedPeriodRevs)) { targetDb.appliedPeriodRevs = []; changed = true; }
    if (!Array.isArray(targetDb.deletedPeriodKeys)) { targetDb.deletedPeriodKeys = []; changed = true; }
    if (!targetDb.settings || typeof targetDb.settings !== 'object') {
      targetDb.settings = {
        orgName: 'المؤسسة العامة للطرق والجسور',
        deptName: 'الإدارة العامة لصيانة الطرق',
        currency: 'ر.ي',
        dieselPrice: 475,
        defaultLedgerMode: 'auto',
        showSupp: true
      };
      changed = true;
    }
    if (!targetDb.smsSettings || typeof targetDb.smsSettings !== 'object') {
      targetDb.smsSettings = {
        directorPhones: '',
        scanAllOutgoing: false,
        includeInbox: true,
        autoScan: true,
        autoApprove100: false,
        lookbackDays: 30,
        lastScanMs: 0,
        customRules: []
      };
      changed = true;
    }
    if (!Array.isArray(targetDb.smsQueue)) { targetDb.smsQueue = []; changed = true; }
    if (!Array.isArray(targetDb.smsProcessedIds)) { targetDb.smsProcessedIds = []; changed = true; }
    if (!Array.isArray(targetDb.smsHistory)) { targetDb.smsHistory = []; changed = true; }
    for (const cat of DEFAULT_CATEGORIES) {
      if (!targetDb.categories.some(c => c.key === cat.key)) {
        const insertAt = Math.min(cat.id - 1, targetDb.categories.length);
        targetDb.categories.splice(insertAt, 0, JSON.parse(JSON.stringify(cat)));
        changed = true;
      }
    }
    if (!targetDb.userWiped) {
      for (const sp of SEED_PERIODS) {
        const pKey = `${sp.year}-${sp.month}`;
        if (targetDb.deletedPeriodKeys.includes(pKey)) continue;
        const revTag = `period_${sp.year}_${sp.month}_r${sp.rev || 1}`;
        const exists = targetDb.periods.some(p => p.year === sp.year && p.month === sp.month);
        if (!exists) {
          injectSeedPeriod(targetDb, sp, false);
          targetDb.audit.unshift({ time: nowStamp(), user: 'النظام', action: `تفريغ بيانات كشف ${sp.label} بدقة 100%` });
          changed = true;
        } else if ((sp.rev || 1) > 1 && !targetDb.appliedPeriodRevs.includes(revTag)) {
          injectSeedPeriod(targetDb, sp, true);
          targetDb.audit.unshift({ time: nowStamp(), user: 'النظام', action: `تحديث صرفيات ${sp.label} وإلغاء الصرفيات السابقة تلقائياً (النسخة المحدّثة r${sp.rev})` });
          changed = true;
        }
      }
      if (window.RM_SEED && window.RM_SEED.SEED_PRODUCTIONS) {
        if (injectSeedProductions(targetDb, window.RM_SEED.SEED_PRODUCTIONS)) changed = true;
      }
    }
    return changed;
  }

  let db = null;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      db = JSON.parse(raw);
      if (db && Array.isArray(db.categories) && db.categories.length) DEFAULT_CATEGORIES = db.categories;
    }
  } catch { db = null; }

  function saveDb() {
    if (!db) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch {}
  }

  const initLedgerMode = (db.settings && db.settings.defaultLedgerMode && db.settings.defaultLedgerMode !== 'auto')
    ? db.settings.defaultLedgerMode
    : (window.innerWidth <= 820 ? 'cards' : 'table');

  const ui = {
    user: null,
    tab: 'home',
    scope: 'monthly', // monthly | quarterly | semiannual | annual
    periodId: (db && db.periods && db.periods[0]?.id) || 1,
    year: (db && db.periods && db.periods[0]?.year) || 2026,
    bucket: 4,
    ledgerMode: initLedgerMode,
    inlineEdit: false,
    search: '',
    sectionFilter: 'all',
    showSupp: db.settings ? db.settings.showSupp !== false : true,
    entryType: 'bulk', // bulk | tx | prod
    bulkPid: null,
    bulkSec: 'main_proc',
    bulkSearch: '',
    bulkCols: 'all',
    bulkMode: 'modified',
    analyticsSub: 'compare', // compare | charts | center
    centerViewId: (db && db.centers && db.centers[0]?.id) || 1,
    cmpGran: 'monthly',
    cmpMetric: 'both', // both | prod | exp
    cmpCenters: [],
    cmpChartType: 'bar',
    chartDataset: 'exp_vs_prod',
    chartType: 'bar',
    chartStyle: 'executive',
    repGran: 'monthly',
    repYear: 2026,
    repBucket: 12,
    repTemplate: 'full_sheet',
    importPreview: null,
    syncPreview: null,
    undoSnapshot: null,
  };

  // ==================== HELPERS & NATIVE BRIDGE ====================
  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmt(n) {
    const r = Math.round(Number(n || 0));
    if (!Number.isFinite(r)) return '0';
    return r < 0 ? '\u2066-' + Math.abs(r).toLocaleString('en-US') + '\u2069' : r.toLocaleString('en-US');
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function nowTime() { return new Date().toTimeString().slice(0, 5); }
  function nowStamp() { return `${today()} ${nowTime()}`; }
  function can(p) { return ui.user && (ROLE_PERMS[ui.user.role] || []).includes(p); }
  function logAudit(action) {
    db.audit.unshift({ time: nowStamp(), user: ui.user ? ui.user.name : 'النظام', action });
    if (db.audit.length > 150) db.audit.length = 150;
  }

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    document.getElementById('toast-stack').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(bin);
  }

  function b64ToUtf8(b64) {
    const bin = atob(b64.trim());
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function downloadOrBridge(filename, mime, content, isBase64 = false) {
    if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
      try {
        const b64 = isBase64 ? content : utf8ToB64(content);
        window.AndroidBridge.saveFile(filename, mime, b64);
        toast(`تم حفظ الملف في التنزيلات: ${filename}`);
        return;
      } catch (e) {
        toast('تعذر الحفظ عبر الهاتف: ' + e.message, 'error');
      }
    }
    let blob;
    if (isBase64) {
      const bin = atob(content);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], { type: mime });
    } else {
      blob = new Blob([content], { type: mime });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`تم حفظ الملف: ${filename}`);
  }

  async function shareFileOrDownload(filename, mime, textContent, title = 'قاعدة بيانات حسابات مراكز الصيانة') {
    // 1. Native Android APK FileProvider Share (WhatsApp, Telegram, Bluetooth, Nearby Share, Files)
    if (window.AndroidBridge && typeof window.AndroidBridge.shareFile === 'function') {
      try {
        window.AndroidBridge.shareFile(filename, mime, utf8ToB64(textContent));
        toast('تم فتح قائمة الإرسال والمشاركة');
        return;
      } catch (e) {
        toast('تعذرت المشاركة المباشرة، جارٍ الحفظ: ' + e.message, 'error');
      }
    }
    // 2. Native iOS Safari / Mobile Web Share API with File Attachment (AirDrop, WhatsApp, Files)
    try {
      const file = new File([textContent], filename, { type: mime });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title, text: 'نسخة قاعدة بيانات نظام حسابات مراكز الصيانة', files: [file] });
        toast('تمت مشاركة ملف قاعدة البيانات');
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    // 3. Clean download fallback on all browsers / offline webviews
    downloadOrBridge(filename, mime, textContent, false);
  }

  function buildDbExportEnvelope(note = '') {
    const dataCopy = JSON.parse(JSON.stringify(db));
    const dataStr = JSON.stringify(dataCopy);
    const totalProd = (dataCopy.productions || []).reduce((s, p) => s + Number(p.amount || 0), 0);
    const progKeys = new Set((dataCopy.categories || []).filter(c => c.group === 'program').map(c => c.key));
    const totalExp = (dataCopy.transactions || []).filter(t => progKeys.has(t.catKey)).reduce((s, t) => s + Number(t.amount || 0), 0);
    return {
      format: 'RoadMaintenanceDB',
      version: '3.0.0',
      exportedAt: nowStamp(),
      exportedBy: ui.user ? ui.user.name : 'مدير النظام العام',
      note: String(note || '').trim(),
      checksum: simpleHash(dataStr),
      stats: {
        periods: (dataCopy.periods || []).length,
        centers: (dataCopy.centers || []).length,
        transactions: (dataCopy.transactions || []).length,
        productions: (dataCopy.productions || []).length,
        totalExp,
        totalProd,
      },
      data: dataCopy,
    };
  }

  function parseDbImportText(rawText) {
    let txt = String(rawText || '').trim();
    if (!txt) throw new Error('الملف أو الكود فارغ');
    let parsed;
    try {
      if (txt.startsWith('RMDB1:')) txt = b64ToUtf8(txt.slice(6));
      parsed = JSON.parse(txt);
    } catch {
      throw new Error('صيغة الملف أو كود النقل غير صالحة — تأكد من اختيار ملف (.json) صحيح أو نسخ الكود كاملاً');
    }
    let data, meta, checksumOk = true;
    if (parsed && parsed.format === 'RoadMaintenanceDB' && parsed.data) {
      data = parsed.data;
      const actualHash = simpleHash(JSON.stringify(data));
      checksumOk = !parsed.checksum || parsed.checksum === actualHash;
      meta = {
        version: parsed.version || '3.0.0',
        exportedAt: parsed.exportedAt || 'غير محدد',
        exportedBy: parsed.exportedBy || 'غير محدد',
        note: parsed.note || '',
        checksumOk,
      };
    } else if (parsed && Array.isArray(parsed.centers) && Array.isArray(parsed.periods)) {
      data = parsed;
      meta = { version: 'نسخة قديمة', exportedAt: 'غير محدد', exportedBy: 'ملف JSON', note: '', checksumOk: true };
    } else {
      throw new Error('صيغة ملف قاعدة البيانات غير صالحة — يرجى اختيار ملف مُصدّر من نظام حسابات مراكز الصيانة');
    }
    if (!Array.isArray(data.centers) || !Array.isArray(data.periods)) {
      throw new Error('قاعدة البيانات المستوردة تفتقد المراكز أو الفترات');
    }
    if (!Array.isArray(data.transactions)) data.transactions = [];
    if (!Array.isArray(data.productions)) data.productions = [];
    if (!Array.isArray(data.categories)) data.categories = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
    if (!Array.isArray(data.audit)) data.audit = [];
    const progKeys = new Set(data.categories.filter(c => c.group === 'program').map(c => c.key));
    const stats = {
      periods: data.periods.length,
      centers: data.centers.length,
      transactions: data.transactions.length,
      productions: data.productions.length,
      totalExp: data.transactions.filter(t => progKeys.has(t.catKey)).reduce((s, t) => s + Number(t.amount || 0), 0),
      totalProd: data.productions.reduce((s, p) => s + Number(p.amount || 0), 0),
    };
    return { data, meta, stats };
  }

  function applyImportedDbReplace(incoming) {
    ui.undoSnapshot = JSON.stringify(db);
    db = JSON.parse(JSON.stringify(incoming.data));
    if (!db.nextId || db.nextId < 5000) {
      const maxId = Math.max(
        1000,
        ...(db.periods || []).map(x => Number(x.id || 0)),
        ...(db.centers || []).map(x => Number(x.id || 0)),
        ...(db.transactions || []).map(x => Number(x.id || 0)),
        ...(db.productions || []).map(x => Number(x.id || 0))
      );
      db.nextId = maxId + 10;
    }
    db.periods.sort((a, b) => (b.year - a.year) || (b.month - a.month));
    ui.periodId = db.periods[0]?.id || 1;
    ui.year = db.periods[0]?.year || 2026;
    ui.centerViewId = db.centers[0]?.id || 1;
    logAudit(`استيراد قاعدة بيانات كاملة (استبدال): ${incoming.stats.periods} أشهر، ${incoming.stats.transactions} حركة صرف، ${incoming.stats.productions} سجل إنتاج (من ${incoming.meta.exportedBy})`);
    saveDb();
  }

  function applyImportedDbMerge(incoming) {
    ui.undoSnapshot = JSON.stringify(db);
    const inc = incoming.data;
    // 1. Merge categories
    for (const c of (inc.categories || [])) {
      if (!db.categories.some(x => x.key === c.key)) db.categories.push(JSON.parse(JSON.stringify(c)));
    }
    // 2. Map & merge centers by name
    const cIdMap = new Map();
    for (const c of (inc.centers || [])) {
      const ex = db.centers.find(x => x.name === c.name) || db.centers.find(x => String(x.code) === String(c.code) && x.section === c.section);
      if (ex) { cIdMap.set(c.id, ex.id); }
      else {
        const nid = db.nextId++;
        db.centers.push({ ...c, id: nid });
        cIdMap.set(c.id, nid);
      }
    }
    // 3. Map & merge periods by (year, month)
    const pIdMap = new Map();
    let addedPeriods = 0;
    for (const p of (inc.periods || [])) {
      const ex = db.periods.find(x => x.year === p.year && x.month === p.month);
      if (ex) { pIdMap.set(p.id, ex.id); }
      else {
        const nid = db.nextId++;
        db.periods.push({ ...p, id: nid });
        pIdMap.set(p.id, nid);
        addedPeriods++;
      }
    }
    db.periods.sort((a, b) => (b.year - a.year) || (b.month - a.month));
    // 4. Merge non-duplicate transactions
    const txSig = t => `${t.periodId}|${t.centerId}|${t.catKey}|${t.amount}|${t.ref || ''}|${t.date || ''}`;
    const existingSigs = new Set(db.transactions.map(txSig));
    let addedTx = 0;
    for (const t of (inc.transactions || [])) {
      const pid = pIdMap.get(t.periodId);
      const cid = cIdMap.get(t.centerId);
      if (!pid || !cid) continue;
      const mapped = { ...t, id: db.nextId++, periodId: pid, centerId: cid };
      const sig = txSig(mapped);
      if (!existingSigs.has(sig)) {
        db.transactions.unshift(mapped);
        existingSigs.add(sig);
        addedTx++;
      }
    }
    // 5. Merge productions (replace-same-month if newer or absent)
    let updatedProd = 0;
    for (const pr of (inc.productions || [])) {
      const pid = pIdMap.get(pr.periodId);
      const cid = cIdMap.get(pr.centerId);
      if (!pid || !cid || !pr.amount) continue;
      const cur = db.productions.find(x => x.periodId === pid && x.centerId === cid);
      if (!cur || (pr.date || '') >= (cur.date || '')) {
        upsertProduction(db, { periodId: pid, centerId: cid, amount: pr.amount, qty: pr.qty || 0, unit: pr.unit || 'ر.ي', date: pr.date, time: pr.time, desc: pr.desc, user: pr.user, silent: true });
        updatedProd++;
      }
    }
    logAudit(`دمج ذكي لقاعدة بيانات مستوردة: +${addedPeriods} فترة، +${addedTx} حركة صرف، ${updatedProd} سجل إنتاج محدث`);
    saveDb();
    return { addedPeriods, addedTx, updatedProd };
  }

  function printOrBridge(title) {
    if (window.AndroidBridge && typeof window.AndroidBridge.printPage === 'function') {
      window.AndroidBridge.printPage(title || 'تقرير حسابات مراكز الصيانة');
    } else {
      window.print();
    }
  }

  function shareOrCopy(title, text) {
    if (window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') {
      window.AndroidBridge.shareText(title, text);
      return;
    }
    if (navigator.share) {
      navigator.share({ title, text }).catch(() => {});
      return;
    }
    navigator.clipboard?.writeText(text).then(() => toast('تم نسخ النص للحافظة')).catch(() => toast('تم تجهيز النص'));
  }

  // Hardware Back Button integration for Android APK
  window.__rmHandleBack = () => {
    const sheet = document.getElementById('sheet-root');
    if (sheet && !sheet.classList.contains('hidden')) {
      closeSheet();
      return true;
    }
    if (ui.user && ui.tab !== 'home') {
      switchTab('home');
      return true;
    }
    return false;
  };

  // ==================== DATA ENGINE ====================
  function getPeriodsBy(scope, year, bucket, periodId) {
    if (scope === 'monthly') {
      const p = db.periods.find(x => x.id === Number(periodId)) || db.periods.find(x => x.year === Number(year) && x.month === Number(bucket));
      return p ? [p] : (db.periods[0] ? [db.periods[0]] : []);
    }
    if (scope === 'quarterly') {
      const q = Number(bucket || 4);
      const ms = [(q - 1) * 3 + 1, (q - 1) * 3 + 2, (q - 1) * 3 + 3];
      return db.periods.filter(p => p.year === Number(year) && ms.includes(p.month));
    }
    if (scope === 'semiannual') {
      const h = Number(bucket || 2);
      return db.periods.filter(p => p.year === Number(year) && (h === 1 ? p.month <= 6 : p.month >= 7));
    }
    return db.periods.filter(p => p.year === Number(year));
  }

  function getActivePeriods() {
    return getPeriodsBy(ui.scope, ui.year, ui.bucket, ui.periodId);
  }

  function computeMatrix(periods, filterIds = null) {
    const pIds = new Set(periods.map(p => p.id));
    const centers = filterIds && filterIds.length ? db.centers.filter(c => filterIds.includes(c.id)) : db.centers;
    const progKeys = new Set(db.categories.filter(c => c.group === 'program').map(c => c.key));
    const byCat = Object.fromEntries(db.categories.map(c => [c.key, 0]));
    const txMap = new Map();
    const prodMap = new Map();

    for (const t of db.transactions) {
      if (!pIds.has(t.periodId)) continue;
      const k = `${t.centerId}:${t.catKey}`;
      const cur = txMap.get(k) || { sum: 0, count: 0 };
      cur.sum += Number(t.amount || 0);
      cur.count += 1;
      txMap.set(k, cur);
    }
    for (const pr of db.productions) {
      if (!pIds.has(pr.periodId)) continue;
      const cur = prodMap.get(pr.centerId) || { sum: 0, count: 0 };
      cur.sum += Number(pr.amount || 0);
      cur.count += 1;
      prodMap.set(pr.centerId, cur);
    }

    let mainTotal = 0, progTotal = 0, adminTotal = 0, prodTotal = 0;
    const rows = centers.map(c => {
      const vals = {}, counts = {};
      let rowProg = 0;
      for (const cat of db.categories) {
        const cell = txMap.get(`${c.id}:${cat.key}`) || { sum: 0, count: 0 };
        vals[cat.key] = cell.sum;
        counts[cat.key] = cell.count;
        byCat[cat.key] = (byCat[cat.key] || 0) + cell.sum;
        if (progKeys.has(cat.key)) rowProg += cell.sum;
      }
      const pr = prodMap.get(c.id) || { sum: 0, count: 0 };
      progTotal += rowProg;
      if (c.section === 'admin_extra') adminTotal += rowProg; else mainTotal += rowProg;
      prodTotal += pr.sum;
      return {
        center: c, vals, counts,
        programTotal: rowProg,
        productionTotal: pr.sum,
        productionCount: pr.count,
        netBalance: pr.sum - rowProg,
        ratio: pr.sum > 0 ? Number(((rowProg / pr.sum) * 100).toFixed(1)) : null,
        efficiency: pr.sum > 0 && rowProg > 0 ? Number((pr.sum / rowProg).toFixed(2)) : null,
      };
    });

    const disbursed = periods.reduce((s, p) => s + Number(p.disbursed || 0), 0);
    const dieselPrice = periods[periods.length - 1]?.dieselPrice || 475;
    const dieselLiters = byCat.proposed_diesel || 0;
    return {
      periods, rows,
      totals: {
        byCat, mainTotal, progTotal, adminTotal, prodTotal,
        netBalance: prodTotal - progTotal,
        ratio: prodTotal > 0 ? Number(((progTotal / prodTotal) * 100).toFixed(1)) : null,
        disbursed, reconBalance: disbursed - mainTotal,
        disbursedPct: mainTotal > 0 ? Math.min(100, Number(((disbursed / mainTotal) * 100).toFixed(1))) : 0,
        dieselLiters, dieselCost: dieselLiters * dieselPrice, dieselPrice
      }
    };
  }

  function computeSmartSummary(matrix) {
    const { rows, totals, periods } = matrix;
    const activeExp = rows.filter(r => r.center.section !== 'admin_extra' && r.programTotal > 0);
    const activeProd = rows.filter(r => r.center.section !== 'admin_extra' && r.productionTotal > 0);
    const active = rows.filter(r => r.center.section !== 'admin_extra' && (r.programTotal > 0 || r.productionTotal > 0));
    const isProdOnly = totals.mainTotal === 0 && totals.prodTotal > 0;
    const sorted = [...(isProdOnly ? activeProd : activeExp)].sort((a, b) => isProdOnly ? (b.productionTotal - a.productionTotal) : (b.programTotal - a.programTotal));
    const top5 = sorted.slice(0, 5);
    const top5Sum = top5.reduce((s, r) => s + (isProdOnly ? r.productionTotal : r.programTotal), 0);
    const baseTotal = isProdOnly ? totals.prodTotal : totals.mainTotal;
    const top5Share = baseTotal > 0 ? Number(((top5Sum / baseTotal) * 100).toFixed(1)) : 0;
    const vals = activeExp.map(r => r.programTotal).sort((a, b) => a - b);
    const median = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
    const outliers = activeExp.filter(r => median > 0 && r.programTotal >= median * 1.9);
    const progCats = db.categories.filter(c => c.group === 'program').map(c => ({
      name: c.name, amount: totals.byCat[c.key] || 0,
      share: totals.progTotal > 0 ? Number((((totals.byCat[c.key] || 0) / totals.progTotal) * 100).toFixed(1)) : 0
    })).sort((a, b) => b.amount - a.amount);

    const periodLabel = periods.map(p => p.label).join(' + ') || 'بدون فترة';
    const insights = [];
    if (totals.reconBalance < 0) {
      insights.push({
        tone: 'warning', title: `فجوة صرف متبقية (${fmt(Math.abs(totals.reconBalance))} ر.ي)`,
        detail: `نسبة الصرف الفعلي ${totals.disbursedPct}% (${fmt(totals.disbursed)} ر.ي) من إجمالي المعتمد بالجدول (${fmt(totals.mainTotal)} ر.ي).`,
        rec: 'جدولة الدفعات المتبقية حسب أولوية الإنتاج الميداني للمراكز.'
      });
    }
    if (top5.length) {
      insights.push({
        tone: isProdOnly ? 'success' : 'info',
        title: isProdOnly ? `أعلى 5 مراكز إنتاجاً (${top5Share}%)` : `تركّز الإنفاق في أعلى 5 مراكز (${top5Share}%)`,
        detail: `${top5.map(r => `${r.center.name} (${fmt(isProdOnly ? r.productionTotal : r.programTotal)})`).join('، ')} بإجمالي ${fmt(top5Sum)} ر.ي.`,
        rec: isProdOnly ? 'مطابقة هذه الإنجازات عند إرفاق كشف العهدة والصرفيات للفترة.' : 'مطابقة إنتاجية هذه المراكز الخمسة شهرياً مع سقوف العهد.'
      });
    }
    if (outliers.length) {
      insights.push({
        tone: 'warning', title: `رصد ${outliers.length} مراكز فوق ضعف الوسيط (${fmt(median)} ر.ي)`,
        detail: outliers.map(r => `${r.center.name}: ${fmt(r.programTotal)}`).join(' • '),
        rec: 'مراجعة مبررات الصرف المرتفع (إنشائية / ديزل / دفعات متكررة).'
      });
    }
    insights.push({
      tone: totals.prodTotal > 0 ? 'success' : 'info',
      title: totals.prodTotal > 0
        ? (isProdOnly ? `إجمالي الإنتاج الموثّق (${fmt(totals.prodTotal)} ر.ي)` : `كفاءة الإنتاج مقابل المصروفات (${totals.ratio}%)`)
        : 'عمود الإنتاج الشهري جاهز للمقارنة',
      detail: totals.prodTotal > 0
        ? (isProdOnly
          ? `تم توثيق الإنتاج لعدد ${activeProd.length} مركزاً وفرعاً بإجمالي ${fmt(totals.prodTotal)} ر.ي (لم تُفرّغ صرفيات هذه الفترة بعد).`
          : `الإنتاج المسجل ${fmt(totals.prodTotal)} ر.ي مقابل مصروف ${fmt(totals.progTotal)} ر.ي (صافي ${fmt(totals.netBalance)} ر.ي).`)
        : 'أضف قيمة الإنتاج الشهري لأي مركز لتظهر نسب الكفاءة والفائض/العجز تلقائياً.',
      rec: 'توثيق مستخلصات الإنتاج شهرياً لرفع دقة قرارات التمويل.'
    });

    const narrative = isProdOnly ? [
      `الخلاصة التنفيذية للإنتاج — ${periodLabel}`,
      `• إجمالي الإنتاج الموثّق: ${fmt(totals.prodTotal)} ر.ي عبر ${activeProd.length} مركزاً وفرعاً.`,
      `• أعلى 5 مراكز إنتاجاً (${top5Share}%): ${top5.map((r, i) => `${i + 1}) ${r.center.name} (${fmt(r.productionTotal)})`).join(' — ')}.`,
      `• حالة الصرفيات: بانتظار إرفاق كشف العهدة والصرفيات لهذه الفترة للمطابقة.`
    ].join('\n') : [
      `الخلاصة التنفيذية لمتخذي القرار — ${periodLabel}`,
      `• إجمالي برنامج المراكز (46 بنداً): ${fmt(totals.mainTotal)} ر.ي (الشامل مع البدلات: ${fmt(totals.progTotal)} ر.ي).`,
      `• المبلغ المصروف الفعلي: ${fmt(totals.disbursed)} ر.ي (${totals.disbursedPct}%) | الرصيد: ${fmt(totals.reconBalance)} ر.ي.`,
      `• المخصصات المساندة: ديزل مقترح ${fmt(totals.dieselLiters)} لتر (${fmt(totals.dieselCost)} ر.ي)، إسفلت سائل ${fmt(totals.byCat.liquid_asphalt || 0)} ر.ي، صرف العيد ${fmt(totals.byCat.eid_disbursement || 0)} ر.ي.`,
      `• أعلى 3 مراكز إنفاقاً: ${top5.slice(0, 3).map((r, i) => `${i + 1}) ${r.center.name} (${fmt(r.programTotal)})`).join(' — ')}.`,
      `• مقارنة الإنتاج بالمصروفات: ${totals.prodTotal > 0 ? `${fmt(totals.prodTotal)} ر.ي (نسبة المصروف ${totals.ratio}%)` : 'بانتظار تسجيل الإنتاج الشهري'}.`
    ].join('\n');

    return { periodLabel, top5, top5Share, isProdOnly, activeCount: active.length, prodCount: activeProd.length, progCats, insights, narrative };
  }

  // ==================== SHEETS & PICKERS ====================
  function openSheet(title, bodyHtml) {
    const root = document.getElementById('sheet-root');
    root.innerHTML = `
      <div class="sheet-panel" role="dialog" aria-modal="true">
        <div class="sheet-handle"></div>
        <div class="sheet-head">
          <strong style="font-size:15px;">${esc(title)}</strong>
          <button type="button" id="sheet-close" class="btn btn-xs">✕ إغلاق</button>
        </div>
        <div class="sheet-body">${bodyHtml}</div>
      </div>
    `;
    root.classList.remove('hidden');
    document.getElementById('sheet-close').onclick = closeSheet;
    root.onclick = e => { if (e.target === root) closeSheet(); };
  }

  function closeSheet() {
    const root = document.getElementById('sheet-root');
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  function openPeriodPickerSheet() {
    const years = [...new Set(db.periods.map(p => p.year))].sort((a, b) => b - a);
    openSheet('اختيار الفترة ومستوى العرض الزمني', `
      <div class="field">
        <label>مستوى العرض</label>
        <div class="segmented" style="width:100%;display:grid;grid-template-columns:repeat(4,1fr);">
          ${[['monthly','شهري'],['quarterly','ربع سنوي'],['semiannual','نصف سنوي'],['annual','سنوي']].map(([k,l]) =>
            `<button type="button" class="seg-btn ${ui.scope === k ? 'active' : ''}" data-pick-scope="${k}">${l}</button>`
          ).join('')}
        </div>
      </div>
      <div id="pp-options" style="display:flex;flex-direction:column;gap:7px;margin-top:12px;"></div>
    `);

    const renderOpts = () => {
      const box = document.getElementById('pp-options');
      if (ui.scope === 'monthly') {
        box.innerHTML = db.periods.map(p => `
          <button type="button" class="btn ${p.id === ui.periodId ? 'btn-primary' : ''}" style="justify-content:space-between;" data-pick-val="${p.id}">
            <span>${esc(p.label)}</span><span class="num" style="font-size:11.5px;opacity:0.85;">${p.year}/${String(p.month).padStart(2,'0')}</span>
          </button>
        `).join('');
      } else if (ui.scope === 'quarterly') {
        box.innerHTML = years.flatMap(y => [4,3,2,1].map(q => `
          <button type="button" class="btn ${ui.year === y && ui.bucket === q ? 'btn-primary' : ''}" data-pick-val="${y}:${q}">الربع ${q} — ${y}</button>
        `)).join('');
      } else if (ui.scope === 'semiannual') {
        box.innerHTML = years.flatMap(y => [2,1].map(h => `
          <button type="button" class="btn ${ui.year === y && ui.bucket === h ? 'btn-primary' : ''}" data-pick-val="${y}:${h}">النصف ${h === 1 ? 'الأول' : 'الثاني'} — ${y}</button>
        `)).join('');
      } else {
        box.innerHTML = years.map(y => `
          <button type="button" class="btn ${ui.year === y ? 'btn-primary' : ''}" data-pick-val="${y}">السنة المالية ${y}</button>
        `).join('');
      }
      box.querySelectorAll('[data-pick-val]').forEach(b => b.onclick = () => {
        const v = b.dataset.pickVal;
        if (ui.scope === 'monthly') { ui.periodId = Number(v); const p = db.periods.find(x => x.id === ui.periodId); if (p) ui.year = p.year; }
        else if (ui.scope === 'annual') ui.year = Number(v);
        else { const [y, bk] = v.split(':'); ui.year = Number(y); ui.bucket = Number(bk); }
        closeSheet(); renderApp();
      });
    };

    document.querySelectorAll('[data-pick-scope]').forEach(b => b.onclick = () => {
      ui.scope = b.dataset.pickScope;
      if (ui.scope === 'quarterly') ui.bucket = 4;
      if (ui.scope === 'semiannual') ui.bucket = 2;
      document.querySelectorAll('[data-pick-scope]').forEach(x => x.classList.toggle('active', x.dataset.pickScope === ui.scope));
      renderOpts();
    });
    renderOpts();
  }

  function openCellSheet(centerId, catKey) {
    const center = db.centers.find(c => c.id === centerId);
    const cat = db.categories.find(c => c.key === catKey);
    const activePeriods = getActivePeriods();
    const pIds = new Set(activePeriods.map(p => p.id));
    const txs = db.transactions.filter(t => pIds.has(t.periodId) && t.centerId === centerId && t.catKey === catKey);
    const sum = txs.reduce((s, t) => s + Number(t.amount || 0), 0);

    openSheet(`${center.name} • ${cat.name}`, `
      <div class="flex-between" style="padding:10px 12px;border-radius:12px;background:var(--emerald-soft);margin-bottom:12px;">
        <span style="font-weight:700;">الإجمالي الحالي (${txs.length} دفعة)</span>
        <strong class="num" style="font-size:16px;">${fmt(sum)} ${esc(cat.unit)}</strong>
      </div>
      ${activePeriods.length === 1 && can('write') ? `
        <form id="sh-add-tx" style="padding:12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:14px;">
          <div style="font-weight:800;font-size:13px;margin-bottom:9px;">+ إضافة دفعة جديدة موثّقة بالتاريخ والوقت</div>
          <div class="grid-2">
            <div class="field"><label>المبلغ</label><input id="st-amt" type="number" step="any" class="input" required placeholder="مثال: 1500000" /></div>
            <div class="field"><label>رقم السند</label><input id="st-ref" class="input" placeholder="اختياري" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>التاريخ</label><input id="st-date" type="date" class="input" value="${today()}" required /></div>
            <div class="field"><label>الوقت</label><input id="st-time" type="time" class="input" value="${nowTime()}" required /></div>
          </div>
          <div class="field"><label>وصف المبلغ وتفاصيل الصرف</label><input id="st-desc" class="input" required placeholder="اكتب وصفاً واضحاً..." /></div>
          <button type="submit" class="btn btn-primary" style="width:100%;">حفظ الدفعة</button>
        </form>
      ` : ''}
      <div style="font-weight:800;margin-bottom:8px;">سجل الدفعات التفصيلي</div>
      ${txs.length === 0 ? '<p class="text-muted">لا توجد دفعات مسجلة في هذه الخلية.</p>' : txs.map(t => `
        <div class="card" style="padding:12px;margin-bottom:9px;">
          <div class="flex-between">
            <strong class="num" style="font-size:15px;color:var(--emerald-900);">${fmt(t.amount)} ${esc(cat.unit)}</strong>
            <span class="badge b-neutral num">${esc(t.date)} • ${esc(t.time)}</span>
          </div>
          <div style="margin:8px 0;">
            ${can('write') ? `<input data-ed-desc="${t.id}" class="input" style="padding:6px 9px;font-size:12.5px;" value="${esc(t.desc)}" />` : `<div>${esc(t.desc)}</div>`}
          </div>
          <div class="flex-between text-muted" style="font-size:11px;">
            <span>المُدخل: ${esc(t.user)} ${t.ref ? `| ${esc(t.ref)}` : ''}</span>
            <div class="flex-gap">
              ${can('write') ? `<button type="button" class="btn btn-xs btn-primary" data-sv-tx="${t.id}">حفظ الوصف</button>` : ''}
              ${can('delete') ? `<button type="button" class="btn btn-xs btn-danger" data-dl-tx="${t.id}">حذف</button>` : ''}
            </div>
          </div>
        </div>
      `).join('')}
    `);

    const f = document.getElementById('sh-add-tx');
    if (f) f.onsubmit = e => {
      e.preventDefault();
      const amt = Number(document.getElementById('st-amt').value);
      db.transactions.unshift({
        id: db.nextId++, periodId: activePeriods[0].id, centerId, catKey, amount: amt,
        date: document.getElementById('st-date').value, time: document.getElementById('st-time').value,
        desc: document.getElementById('st-desc').value, ref: document.getElementById('st-ref').value,
        user: ui.user.name
      });
      logAudit(`إضافة دفعة (${fmt(amt)}) — ${center.name} / ${cat.name}`);
      saveDb(); toast('تم حفظ الدفعة بنجاح'); renderApp(); openCellSheet(centerId, catKey);
    };
    document.querySelectorAll('[data-sv-tx]').forEach(b => b.onclick = () => {
      const id = Number(b.dataset.svTx), tx = db.transactions.find(x => x.id === id);
      if (tx) { tx.desc = document.querySelector(`[data-ed-desc="${id}"]`).value; logAudit(`تعديل وصف دفعة #${id}`); saveDb(); toast('تم تحديث الوصف'); }
    });
    document.querySelectorAll('[data-dl-tx]').forEach(b => b.onclick = () => {
      const id = Number(b.dataset.dlTx);
      db.transactions = db.transactions.filter(x => x.id !== id);
      logAudit(`حذف دفعة صرف #${id}`); saveDb(); toast('تم حذف الدفعة'); renderApp(); openCellSheet(centerId, catKey);
    });
  }

  function openProdSheet(centerId) {
    const center = db.centers.find(c => c.id === centerId);
    const activePeriods = getActivePeriods();
    const pIds = new Set(activePeriods.map(p => p.id));
    const list = db.productions.filter(x => pIds.has(x.periodId) && x.centerId === centerId);
    const sum = list.reduce((s, r) => s + Number(r.amount || 0), 0);

    openSheet(`الإنتاج الشهري • ${center.name}`, `
      <div class="flex-between" style="padding:10px 12px;border-radius:12px;background:var(--gold-soft);margin-bottom:10px;">
        <div>
          <div style="font-weight:700;">الإنتاج الشهري إلى تاريخه</div>
          ${list[0] ? `<div class="text-muted num" style="font-size:11px;">حتى تاريخ: ${esc(list[0].date)}</div>` : ''}
        </div>
        <strong class="num text-gold" style="font-size:16px;">${fmt(sum)} ر.ي</strong>
      </div>
      ${activePeriods.length === 1 && can('write') ? `
        <form id="sh-add-pr" style="padding:12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:14px;">
          <div class="badge b-warning" style="margin-bottom:8px;white-space:normal;line-height:1.4;">تنبيه: حفظ إنتاج جديد لنفس الشهر يُلغي الإنتاج السابق تلقائياً ويعتمد الجديد إلى تاريخه</div>
          <div class="grid-2">
            <div class="field"><label>قيمة الإنتاج إلى تاريخه (ر.ي)</label><input id="sp-amt" type="number" step="any" class="input" required value="${sum || ''}" placeholder="مثال: 50000000" /></div>
            <div class="field"><label>الكمية والوحدة</label><div class="flex-gap"><input id="sp-qty" type="number" class="input" value="0" style="width:80px;"/><select id="sp-unit" class="select" style="flex:1;"><option>ر.ي</option><option>م²</option><option>م³</option><option>طن</option><option>كم</option></select></div></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>الإنتاج إلى تاريخ</label><input id="sp-date" type="date" class="input" value="${today()}" required /></div>
            <div class="field"><label>الوقت</label><input id="sp-time" type="time" class="input" value="${nowTime()}" /></div>
          </div>
          <div class="field"><label>وصف وملاحظات الإنتاج</label><input id="sp-desc" class="input" required value="${esc(list[0]?.desc || '')}" placeholder="مثال: روتينية + طارئة / مشاريع..." /></div>
          <button type="submit" class="btn btn-gold" style="width:100%;">حفظ الإنتاج الأحدث (وإلغاء السابق للشهر)</button>
        </form>
      ` : ''}
      ${list.map(r => `
        <div class="card" style="padding:11px;margin-bottom:8px;">
          <div class="flex-between"><strong class="num text-gold">${fmt(r.amount)} ر.ي</strong><span class="badge b-neutral num">إلى تاريخ: ${esc(r.date)}</span></div>
          <div style="margin:6px 0;font-size:12.5px;">${esc(r.desc)} ${r.qty ? `(${r.qty} ${esc(r.unit)})` : ''}</div>
          ${can('delete') ? `<button type="button" class="btn btn-xs btn-danger" data-dl-pr="${r.id}">حذف</button>` : ''}
        </div>
      `).join('') || '<p class="text-muted">لا يوجد إنتاج شهري مسجل لهذا المركز بعد.</p>'}
    `);

    const f = document.getElementById('sh-add-pr');
    if (f) f.onsubmit = e => {
      e.preventDefault();
      const amt = Number(document.getElementById('sp-amt').value);
      const replaced = upsertProduction(db, {
        periodId: activePeriods[0].id,
        centerId,
        amount: amt,
        qty: Number(document.getElementById('sp-qty').value || 0),
        unit: document.getElementById('sp-unit').value,
        date: document.getElementById('sp-date').value,
        time: document.getElementById('sp-time').value,
        desc: document.getElementById('sp-desc').value,
        user: ui.user.name
      });
      saveDb();
      toast(replaced ? 'تم إلغاء الإنتاج السابق وحفظ الإنتاج الأحدث للشهر' : 'تم حفظ الإنتاج الشهري إلى تاريخه');
      renderApp(); openProdSheet(centerId);
    };
    document.querySelectorAll('[data-dl-pr]').forEach(b => b.onclick = () => {
      db.productions = db.productions.filter(x => x.id !== Number(b.dataset.dlPr));
      saveDb(); renderApp(); openProdSheet(centerId);
    });
  }

  function exportCsv(matrix) {
    const prog = db.categories.filter(c => c.group === 'program');
    const supp = db.categories.filter(c => c.group !== 'program');
    const hdr = ['م', 'الفرع / المركز', ...prog.map(c => c.name), 'إجمالي المصروف', 'الإنتاج الشهري', 'صافي الإنتاج-المصروف', ...supp.map(c => c.name)];
    const lines = [hdr, ...matrix.rows.map((r, i) => [
      r.center.code || i + 1, r.center.name, ...prog.map(c => r.vals[c.key] || 0),
      r.programTotal, r.productionTotal, r.netBalance, ...supp.map(c => r.vals[c.key] || 0)
    ])];
    const csv = '\uFEFF' + lines.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    downloadOrBridge(`road_maintenance_${today()}.csv`, 'text/csv;charset=utf-8', csv, false);
  }

  // ==================== v3.3.0 PERIODS, EXPRESSION & WIPE HELPERS ====================
  function arabicMonthOptionsHtml(selectedMonth = 1) {
    let html = '';
    for (let m = 1; m <= 12; m++) {
      html += `<option value="${m}" ${m === Number(selectedMonth) ? 'selected' : ''}>${m} — ${esc(ARABIC_MONTHS[m] || m)}</option>`;
    }
    return html;
  }

  function addPeriodMonth(year, month, switchToNew = true) {
    const y = Number(year), m = Number(month);
    if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 1 || m > 12) {
      toast('يرجى إدخال سنة وشهر صحيحين (2000–2100)', 'error');
      return null;
    }
    const existing = db.periods.find(p => p.year === y && p.month === m);
    if (existing) {
      if (switchToNew) { ui.scope = 'monthly'; ui.periodId = existing.id; ui.year = y; ui.bulkPid = existing.id; }
      toast(`الفترة ${existing.label} موجودة مسبقاً — تم فتحها`);
      return existing;
    }
    const pKey = `${y}-${m}`;
    db.deletedPeriodKeys = (db.deletedPeriodKeys || []).filter(k => k !== pKey);
    const created = {
      id: db.nextId++,
      year: y,
      month: m,
      label: `${ARABIC_MONTHS[m]} ${y}`,
      disbursed: 0,
      dieselPrice: Number(db.settings?.dieselPrice || 475),
      notes: ''
    };
    db.periods.push(created);
    db.periods.sort((a, b) => (b.year - a.year) || (b.month - a.month));
    if (switchToNew) { ui.scope = 'monthly'; ui.periodId = created.id; ui.year = y; ui.bulkPid = created.id; }
    logAudit(`إضافة فترة جديدة: ${created.label}`);
    saveDb();
    toast(`تمت إضافة ${created.label} بنجاح ✓`);
    return created;
  }

  function addFullYear(year, switchToFirst = true) {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      toast('يرجى إدخال سنة صحيحة (2000–2100)', 'error');
      return 0;
    }
    let added = 0;
    let firstCreated = null;
    for (let m = 1; m <= 12; m++) {
      if (!db.periods.some(p => p.year === y && p.month === m)) {
        const pKey = `${y}-${m}`;
        db.deletedPeriodKeys = (db.deletedPeriodKeys || []).filter(k => k !== pKey);
        const created = {
          id: db.nextId++,
          year: y,
          month: m,
          label: `${ARABIC_MONTHS[m]} ${y}`,
          disbursed: 0,
          dieselPrice: Number(db.settings?.dieselPrice || 475),
          notes: ''
        };
        db.periods.push(created);
        if (!firstCreated) firstCreated = created;
        added++;
      }
    }
    db.periods.sort((a, b) => (b.year - a.year) || (b.month - a.month));
    if (added > 0) {
      if (switchToFirst && firstCreated) {
        ui.scope = 'monthly';
        ui.periodId = firstCreated.id;
        ui.year = y;
        ui.bulkPid = firstCreated.id;
      }
      logAudit(`إضافة سنة كاملة ${y} (${added} شهراً جديداً)`);
      saveDb();
      toast(`تمت إضافة سنة ${y} كاملة (${added} شهراً جديداً) ✓`);
    } else {
      toast(`جميع أشهر سنة ${y} موجودة مسبقاً`);
    }
    return added;
  }

  function openAddPeriodSheet(onAdded) {
    if (!(can('write') || can('structure'))) {
      toast('صلاحيتك للعرض فقط ولا تسمح بإضافة فترات جديدة', 'error');
      return;
    }
    const maxY = db.periods.length ? Math.max(...db.periods.map(p => p.year)) : 2026;
    const latest = [...db.periods].sort((a, b) => (b.year - a.year) || (b.month - a.month))[0];
    let defY = latest ? latest.year : 2026;
    let defM = latest ? latest.month + 1 : 1;
    if (defM > 12) { defM = 1; defY++; }

    openSheet('إضافة شهر أو سنة جديدة', `
      <div style="font-size:12.5px;color:var(--ink-2);margin-bottom:12px;line-height:1.6;">
        أضف شهراً واحداً أو سنة مالية كاملة (12 شهراً) للبدء في تفريغ المصروفات والإنتاج مباشرة.
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div class="field">
          <label>السنة الميلادية</label>
          <input id="ap-year" type="number" min="2000" max="2100" class="input num" value="${defY}" />
        </div>
        <div class="field">
          <label>الشهر</label>
          <select id="ap-month" class="select">${arabicMonthOptionsHtml(defM)}</select>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button type="button" id="ap-add-one" class="btn btn-primary" style="width:100%;padding:11px;">+ إضافة الشهر المحدد وفتحه</button>
        <button type="button" id="ap-add-year" class="btn btn-gold" style="width:100%;padding:11px;">+ إضافة سنة كاملة (12 شهراً دفعة واحدة)</button>
        <button type="button" id="ap-add-next-year" class="btn" style="width:100%;">+ إضافة سنة ${maxY + 1} كاملة سريعاً</button>
      </div>
    `);

    document.getElementById('ap-add-one').onclick = () => {
      const p = addPeriodMonth(document.getElementById('ap-year').value, document.getElementById('ap-month').value, true);
      if (p) { closeSheet(); if (onAdded) onAdded(p); renderApp(); }
    };
    document.getElementById('ap-add-year').onclick = () => {
      addFullYear(document.getElementById('ap-year').value, true);
      closeSheet(); if (onAdded) onAdded(); renderApp();
    };
    document.getElementById('ap-add-next-year').onclick = () => {
      addFullYear(maxY + 1, true);
      closeSheet(); if (onAdded) onAdded(); renderApp();
    };
  }

  function parseCellExpr(raw) {
    if (raw === null || raw === undefined) return { sum: 0, parts: [], valid: true };
    const normalized = String(raw)
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[,،\s\u200f\u200e\u2066\u2069]/g, '')
      .replace(/^=+/, '');
    if (!normalized) return { sum: 0, parts: [], valid: true };
    if (!/^[+\-]?\d+(\.\d+)?([+\-]\d+(\.\d+)?)*$/.test(normalized)) {
      return { sum: NaN, parts: [], valid: false };
    }
    const tokens = normalized.match(/[+\-]?\d+(\.\d+)?/g) || [];
    const parts = tokens.map(Number).filter(n => Number.isFinite(n) && n !== 0);
    const sum = parts.reduce((a, b) => a + b, 0);
    return { sum, parts, valid: true };
  }

  function openConfirmWipeSheet({ title, message, confirmLabel, onConfirm }) {
    openSheet(title, `
      <div class="settings-danger-box" style="margin-bottom:14px;">
        <div style="font-weight:800;color:var(--danger);margin-bottom:6px;">⚠ تأكيد عملية المسح</div>
        <div style="font-size:13px;line-height:1.7;">${esc(message)}</div>
        <div class="text-muted" style="font-size:11.5px;margin-top:8px;">سيتم حفظ نسخة أمان تلقائية تتيح لك التراجع بضغطة زر واحدة من شاشة الإعدادات أو التصدير.</div>
      </div>
      <div class="flex-gap">
        <button type="button" id="cw-go" class="btn btn-danger" style="flex:1;padding:11px;">${esc(confirmLabel)}</button>
        <button type="button" id="cw-cancel" class="btn" style="flex:1;padding:11px;">إلغاء</button>
      </div>
    `);
    document.getElementById('cw-cancel').onclick = closeSheet;
    document.getElementById('cw-go').onclick = () => {
      ui.undoSnapshot = JSON.stringify(db);
      closeSheet();
      onConfirm();
      saveDb();
      renderApp();
    };
  }

  // ==================== NAVIGATION & SHELL ====================
  function switchTab(tab) {
    ui.tab = tab;
    const primaryTab = ['reports', 'importer', 'sync', 'structure', 'users', 'settings', 'sms'].includes(tab) ? 'more' : tab;
    document.querySelectorAll('#desktop-nav .sb-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.bottom-nav .bn-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === primaryTab));
    const btnSet = document.getElementById('btn-settings');
    if (btnSet) btnSet.classList.toggle('active', tab === 'settings');
    document.getElementById('tb-title-desktop').textContent = TAB_TITLES[tab] || 'حسابات مراكز الصيانة';
    document.getElementById('tb-mobile-sub').textContent = TAB_TITLES[tab] || '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  }

  function renderMonthStrip() {
    const el = document.getElementById('month-strip');
    if (!el) return;
    const periods = [...db.periods].sort((a, b) => (b.year - a.year) || (b.month - a.month));
    const pills = [];
    if (can('write') || can('structure')) {
      pills.push(`<button type="button" class="ms-pill ms-add" data-ms-add="1">+ شهر / سنة</button>`);
    }
    periods.forEach(p => {
      const isActive = ui.scope === 'monthly' && ui.periodId === p.id;
      pills.push(`<button type="button" class="ms-pill ${isActive ? 'active' : ''}" data-ms-pid="${p.id}">${esc(p.label)}</button>`);
    });
    const yr = ui.year || periods[0]?.year || 2026;
    const yrPeriods = periods.filter(p => p.year === yr);
    const isQ4 = ui.scope === 'quarterly' && ui.year === yr && ui.bucket === 4;
    const isQ3 = ui.scope === 'quarterly' && ui.year === yr && ui.bucket === 3;
    const isH2 = ui.scope === 'semiannual' && ui.year === yr && ui.bucket === 2;
    const isAnn = ui.scope === 'annual' && ui.year === yr;
    const q4Cnt = yrPeriods.filter(p => p.month >= 10 && p.month <= 12).length;
    const q3Cnt = yrPeriods.filter(p => p.month >= 7 && p.month <= 9).length;
    const h2Cnt = yrPeriods.filter(p => p.month >= 7 && p.month <= 12).length;
    if (q4Cnt) pills.push(`<button type="button" class="ms-pill ms-q ${isQ4 ? 'active' : ''}" data-ms-q="4">الربع الرابع ${yr} (${q4Cnt} أشهر)</button>`);
    if (q3Cnt) pills.push(`<button type="button" class="ms-pill ms-q ${isQ3 ? 'active' : ''}" data-ms-q="3">الربع الثالث ${yr} (${q3Cnt} أشهر)</button>`);
    if (h2Cnt >= 4) pills.push(`<button type="button" class="ms-pill ms-q ${isH2 ? 'active' : ''}" data-ms-h="2">النصف الثاني ${yr} (${h2Cnt} أشهر)</button>`);
    if (yrPeriods.length) pills.push(`<button type="button" class="ms-pill ms-q ${isAnn ? 'active' : ''}" data-ms-yr="${yr}">إجمالي سنة ${yr} (${yrPeriods.length} أشهر)</button>`);
    el.innerHTML = pills.join('');

    el.querySelectorAll('[data-ms-pid]').forEach(b => b.onclick = () => {
      ui.scope = 'monthly';
      ui.periodId = Number(b.dataset.msPid);
      const p = db.periods.find(x => x.id === ui.periodId);
      if (p) ui.year = p.year;
      renderApp();
    });
    el.querySelectorAll('[data-ms-q]').forEach(b => b.onclick = () => { ui.scope = 'quarterly'; ui.year = yr; ui.bucket = Number(b.dataset.msQ); renderApp(); });
    el.querySelectorAll('[data-ms-h]').forEach(b => b.onclick = () => { ui.scope = 'semiannual'; ui.year = yr; ui.bucket = Number(b.dataset.msH); renderApp(); });
    const yrBtn = el.querySelector('[data-ms-yr]');
    if (yrBtn) yrBtn.onclick = () => { ui.scope = 'annual'; ui.year = Number(yrBtn.dataset.msYr); renderApp(); };
    const addBtn = el.querySelector('[data-ms-add]');
    if (addBtn) addBtn.onclick = () => openAddPeriodSheet();
  }

  function renderApp() {
    if (!ui.user) return;
    if (db.settings && db.settings.orgName) {
      const sbSub = document.querySelector('.sb-sub');
      if (sbSub) sbSub.textContent = db.settings.orgName;
    }
    renderMonthStrip();
    const periods = getActivePeriods();
    const matrix = computeMatrix(periods);
    const summary = computeSmartSummary(matrix);
    document.getElementById('active-period-label').textContent = summary.periodLabel.length > 22 ? summary.periodLabel.slice(0, 20) + '…' : summary.periodLabel;
    document.getElementById('sb-user-name').textContent = ui.user.name;
    document.getElementById('sb-user-role').textContent = ROLE_LABELS[ui.user.role] || ui.user.role;

    const root = document.getElementById('page-wrap');
    if (ui.tab === 'home') renderHome(root, matrix, summary);
    else if (ui.tab === 'ledger') renderLedger(root, matrix);
    else if (ui.tab === 'entry') renderEntry(root);
    else if (ui.tab === 'sms') renderSmsCenter(root);
    else if (ui.tab === 'analytics') renderAnalytics(root, matrix, summary);
    else if (ui.tab === 'more') renderMoreHub(root, matrix);
    else if (ui.tab === 'reports') renderReports(root);
    else if (ui.tab === 'importer') renderImporter(root);
    else if (ui.tab === 'sync') renderSync(root);
    else if (ui.tab === 'structure') renderStructure(root);
    else if (ui.tab === 'users') renderUsers(root);
    else if (ui.tab === 'settings') renderSettings(root);
  }

  // ==================== VIEW 1: HOME (EXECUTIVE HERO + SMART SUMMARY) ====================
  function renderHome(root, matrix, summary) {
    const t = matrix.totals;
    const isProdOnly = summary.isProdOnly;
    const smsPending = (db.smsQueue || []).length;
    const allMonthsChron = [...db.periods].sort((a, b) => (a.year - b.year) || (a.month - b.month));
    const prodSummaryMonths = allMonthsChron.map(p => {
      const mPr = db.productions.filter(x => x.periodId === p.id);
      const sum = mPr.reduce((s, x) => s + Number(x.amount || 0), 0);
      const centersCnt = new Set(mPr.filter(x => x.amount > 0).map(x => x.centerId)).size;
      const asOf = mPr[0]?.date || '';
      return { p, sum, centersCnt, asOf };
    }).filter(x => x.sum > 0);
    const totalAllMonthsProd = prodSummaryMonths.reduce((s, x) => s + x.sum, 0);

    root.innerHTML = `
      ${smsPending > 0 ? `
        <div class="sms-banner no-print">
          <div style="font-size:13px;font-weight:800;color:var(--ink);">
            📩 لديك <span class="num" style="color:var(--gold);">${smsPending}</span> رسالة تحويل SMS بانتظار المراجعة والاعتماد الفوري
          </div>
          <button type="button" class="btn btn-xs btn-gold" data-qa="sms">مراجعة واعتماد الآن</button>
        </div>
      ` : ''}
      <section class="hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-kicker">
              <span>${isProdOnly ? 'إجمالي الإنتاج الشهري الموثّق' : 'إجمالي برنامج الصيانة الروتينية'}</span>
              <span class="hero-gold-tag">${esc(summary.periodLabel)}</span>
            </div>
            <div class="hero-amount" style="${isProdOnly ? 'color:#F3CE82;' : ''}"><span class="num">${fmt(isProdOnly ? t.prodTotal : t.mainTotal)}</span><span class="hero-currency">ر.ي</span></div>
            <div class="hero-sub">${isProdOnly
              ? `إنتاج موثّق لعدد <strong class="num" style="color:#F3CE82;">${summary.prodCount}</strong> مركزاً وفرعاً • بانتظار كشف الصرفيات لهذه الفترة`
              : `الشامل مع بدلات الإدارة العامة: <strong class="num" style="color:#F3CE82;">${fmt(t.progTotal)}</strong> ر.ي • ${summary.activeCount} مركزاً نشطاً`}</div>
          </div>
          <button type="button" class="btn btn-xs btn-gold no-print" data-qa="sync" style="align-self:flex-start;box-shadow:0 4px 12px rgba(0,0,0,0.22);">⇄ تصدير / استيراد البيانات</button>
        </div>

        <div class="hero-progress-wrap">
          <div class="hero-progress-head">
            <span>${isProdOnly ? 'نسبة تغطية الإنتاج بالمراكز' : 'نسبة الصرف الفعلي من المعتمد'}</span>
            <strong class="num">${isProdOnly ? Math.min(100, Math.round((summary.prodCount / 22) * 100)) : t.disbursedPct}%</strong>
          </div>
          <div class="hero-progress-track"><div class="hero-progress-fill" style="width:${isProdOnly ? Math.min(100, Math.round((summary.prodCount / 22) * 100)) : t.disbursedPct}%;"></div></div>
        </div>

        <div class="hero-metrics">
          <div class="hm-item">
            <div class="hm-label">المصروف الفعلي</div>
            <div class="hm-val num">${fmt(t.disbursed)}</div>
          </div>
          <div class="hm-item">
            <div class="hm-label">الرصيد المتبقي</div>
            <div class="hm-val num" style="color:${t.reconBalance < 0 ? '#FCA5A5' : '#86EFAC'};">${fmt(t.reconBalance)}</div>
          </div>
          <div class="hm-item">
            <div class="hm-label">الإنتاج الشهري</div>
            <div class="hm-val num" style="color:#F3CE82;">${fmt(t.prodTotal)}</div>
          </div>
          <div class="hm-item">
            <div class="hm-label">الديزل المقترح</div>
            <div class="hm-val num">${fmt(t.dieselLiters)} <small style="font-size:10px;opacity:0.8;">لتر</small></div>
          </div>
        </div>
      </section>

      <!-- QUICK ACTIONS -->
      <section class="quick-actions no-print">
        <button type="button" class="qa-btn" data-qa="sms">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg></span>
          <span class="qa-label">رسائل SMS التلقائي ${smsPending > 0 ? `<span class="qa-badge num">${smsPending}</span>` : ''}</span>
        </button>
        <button type="button" class="qa-btn" data-qa="entry">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/></svg></span>
          <span class="qa-label">إدخال جماعي بالجدول</span>
        </button>
        <button type="button" class="qa-btn" data-qa-add-period="1">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M12 14v4M10 16h4"/></svg></span>
          <span class="qa-label">+ إضافة شهر / سنة</span>
        </button>
        <button type="button" class="qa-btn" data-qa="settings">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
          <span class="qa-label">إعدادات ومسح البيانات</span>
        </button>
        <button type="button" class="qa-btn" data-qa="importer">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></span>
          <span class="qa-label">استيراد Excel/PDF</span>
        </button>
        <button type="button" class="qa-btn" data-qa="reports">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span>
          <span class="qa-label">التقارير والطباعة</span>
        </button>
      </section>

      <!-- 7-MONTH PRODUCTION OVERVIEW (JUNE - DECEMBER 2026) -->
      ${prodSummaryMonths.length ? `
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">ملخص الإنتاج الشهري الموثّق (${prodSummaryMonths.length} أشهر)</h2>
            <span class="badge b-gold num" style="font-size:12px;">الإجمالي: ${fmt(totalAllMonthsProd)} ر.ي</span>
          </div>
          <div class="card-body" style="padding-top:10px;">
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:8px;">
              ${prodSummaryMonths.map(m => {
                const isCur = ui.scope === 'monthly' && ui.periodId === m.p.id;
                return `
                  <button type="button" data-jump-pid="${m.p.id}" style="text-align:right;padding:10px 12px;border-radius:12px;border:1.5px solid ${isCur ? 'var(--gold)' : 'var(--border)'};background:${isCur ? 'var(--gold-soft)' : 'var(--surface-2)'};cursor:pointer;transition:all .15s;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                      <strong style="font-size:12.5px;color:var(--ink);">${esc(m.p.label)}</strong>
                      <span class="badge b-neutral" style="font-size:10px;">${m.centersCnt} مركز</span>
                    </div>
                    <div class="num text-gold" style="font-weight:800;font-size:14px;margin-top:5px;">${fmt(m.sum)}</div>
                    <div class="text-muted num" style="font-size:10px;margin-top:2px;">إلى ${esc(m.asOf)}</div>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </section>
      ` : ''}

      <!-- SMART DECISION-MAKER BRIEF -->
      <section class="card">
        <div class="card-head">
          <h2 class="card-title">الخلاصة الذكية لمتخذي القرار</h2>
          <div class="flex-gap no-print">
            <button type="button" id="btn-share-brief" class="btn btn-sm btn-gold">مشاركة / نسخ</button>
            <button type="button" id="btn-print-brief" class="btn btn-sm btn-primary">طباعة PDF</button>
          </div>
        </div>
        <div class="card-body">
          <div class="grid-2">
            <div>
              ${summary.insights.map(ins => `
                <div class="insight-card ${ins.tone}">
                  <div class="insight-t">${esc(ins.title)}</div>
                  <div class="insight-d">${esc(ins.detail)}</div>
                  <div class="insight-r">التوصية: ${esc(ins.rec)}</div>
                </div>
              `).join('')}
            </div>
            <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:14px;padding:14px;display:flex;flex-direction:column;justify-content:space-between;">
              <div>
                <div style="font-weight:800;font-size:13px;margin-bottom:8px;">المذكرة التنفيذية المختصرة</div>
                <pre style="white-space:pre-wrap;font-family:inherit;font-size:12.5px;line-height:1.8;margin:0;">${esc(summary.narrative)}</pre>
              </div>
              <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
                <div style="font-weight:800;font-size:12px;margin-bottom:6px;color:var(--ink-2);">${isProdOnly ? `أعلى 5 مراكز إنتاجاً (${summary.top5Share}%)` : `أعلى 5 مراكز إنفاقاً (${summary.top5Share}%)`}</div>
                ${summary.top5.map((r, i) => `
                  <div class="flex-between" style="padding:4px 0;font-size:12.5px;border-bottom:1px dashed var(--border);">
                    <span><strong>${i + 1}. ${esc(r.center.name)}</strong></span>
                    <span class="num ${isProdOnly ? 'text-gold' : ''}" style="font-weight:800;">${fmt(isProdOnly ? r.productionTotal : r.programTotal)} <small style="font-weight:400;">ر.ي</small></span>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- HOME CHARTS -->
      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h3 class="card-title">${isProdOnly ? 'أعلى 8 مراكز — الإنتاج الشهري' : 'أعلى 8 مراكز — المصروف مقابل الإنتاج'}</h3><span class="badge b-neutral">ر.ي</span></div>
          <div class="chart-box">
            <canvas id="home-c1" class="chart-canvas" data-h="255"></canvas>
            <div id="home-l1" class="chart-legend"></div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h3 class="card-title">${isProdOnly ? 'توزيع الإنتاج حسب أعلى المراكز' : 'توزيع المصروفات حسب العهدة'}</h3><span class="badge b-gold">نسبة مئوية</span></div>
          <div class="chart-box">
            <canvas id="home-c2" class="chart-canvas" data-h="255"></canvas>
            <div id="home-l2" class="chart-legend"></div>
          </div>
        </section>
      </div>
    `;

    root.querySelectorAll('[data-qa]').forEach(b => b.onclick = () => {
      if (b.dataset.qa === 'entry') ui.entryType = 'bulk';
      switchTab(b.dataset.qa);
    });
    root.querySelectorAll('[data-qa-add-period]').forEach(b => b.onclick = () => openAddPeriodSheet());
    root.querySelectorAll('[data-jump-pid]').forEach(b => b.onclick = () => {
      ui.scope = 'monthly';
      ui.periodId = Number(b.dataset.jumpPid);
      const p = db.periods.find(x => x.id === ui.periodId);
      if (p) ui.year = p.year;
      renderApp();
    });
    document.getElementById('btn-share-brief').onclick = () => shareOrCopy('الخلاصة التنفيذية — حسابات مراكز الصيانة', summary.narrative);
    document.getElementById('btn-print-brief').onclick = () => printOrBridge('الملخص الذكي — حسابات مراكز الصيانة');

    const top8 = [...matrix.rows]
      .filter(r => r.center.section !== 'admin_extra' && (r.programTotal > 0 || r.productionTotal > 0))
      .sort((a, b) => isProdOnly ? (b.productionTotal - a.productionTotal) : (b.programTotal - a.programTotal))
      .slice(0, 8);
    window.RMCharts.render(document.getElementById('home-c1'), {
      type: 'bar', style: 'executive', labels: top8.map(r => r.center.name),
      datasets: isProdOnly
        ? [{ label: 'الإنتاج الشهري', data: top8.map(r => r.productionTotal), color: '#C48B2E' }]
        : [{ label: 'المصروفات', data: top8.map(r => r.programTotal), color: '#0E322A' }, { label: 'الإنتاج الشهري', data: top8.map(r => r.productionTotal), color: '#C48B2E' }],
      legendEl: document.getElementById('home-l1')
    });
    const cats = summary.progCats.filter(c => c.amount > 0);
    if (cats.length) {
      window.RMCharts.render(document.getElementById('home-c2'), {
        type: 'doughnut', style: 'executive', labels: cats.map(c => c.name),
        datasets: [{ label: 'المصروف', data: cats.map(c => c.amount) }],
        legendEl: document.getElementById('home-l2')
      });
    } else if (top8.length) {
      window.RMCharts.render(document.getElementById('home-c2'), {
        type: 'doughnut', style: 'executive', labels: top8.map(r => r.center.name),
        datasets: [{ label: 'الإنتاج', data: top8.map(r => r.productionTotal) }],
        legendEl: document.getElementById('home-l2')
      });
    }
  }

  // ==================== VIEW 2: LEDGER (EXECUTIVE CARDS + FULL MATRIX) ====================
  function renderLedger(root, matrix) {
    const singleP = matrix.periods.length === 1 ? matrix.periods[0] : null;
    const prog = db.categories.filter(c => c.group === 'program');
    const supp = ui.showSupp ? db.categories.filter(c => c.group !== 'program') : [];
    const rows = matrix.rows.filter(r =>
      (ui.sectionFilter === 'all' || r.center.section === ui.sectionFilter) &&
      (!ui.search || r.center.name.includes(ui.search.trim()))
    );

    root.innerHTML = `
      <div class="card no-print" style="padding:12px 14px;">
        <div class="flex-between">
          <div class="segmented">
            <button type="button" class="seg-btn ${ui.ledgerMode === 'cards' ? 'active' : ''}" data-lmode="cards">بطاقات المراكز (للهاتف)</button>
            <button type="button" class="seg-btn ${ui.ledgerMode === 'table' ? 'active' : ''}" data-lmode="table">الجدول التفصيلي الكامل</button>
          </div>
          <div class="flex-gap">
            ${can('write') ? `<button type="button" id="l-bulk" class="btn btn-sm btn-gold">✎ إدخال جماعي في الجدول</button>` : ''}
            ${ui.ledgerMode === 'table' && singleP && can('write') ? `
              <button type="button" id="l-inline" class="btn btn-sm ${ui.inlineEdit ? 'btn-primary' : ''}">${ui.inlineEdit ? '✓ تعديل مباشر مُفعّل' : 'تعديل سريع'}</button>
            ` : ''}
            <button type="button" id="l-csv" class="btn btn-sm btn-primary">تصدير Excel</button>
          </div>
        </div>
        <div class="flex-gap" style="margin-top:10px;">
          <input id="l-search" class="input" style="flex:1;min-width:170px;padding:8px 11px;" placeholder="بحث باسم المركز أو الفرع..." value="${esc(ui.search)}" />
          <select id="l-sec" class="select" style="width:auto;padding:8px 11px;">
            <option value="all" ${ui.sectionFilter === 'all' ? 'selected' : ''}>الكل (${matrix.rows.length})</option>
            <option value="main" ${ui.sectionFilter === 'main' ? 'selected' : ''}>مراكز الصيانة</option>
            <option value="procurement" ${ui.sectionFilter === 'procurement' ? 'selected' : ''}>مشتريات ومشاريع</option>
            <option value="admin_extra" ${ui.sectionFilter === 'admin_extra' ? 'selected' : ''}>بدلات وإدارة عامة</option>
          </select>
        </div>
      </div>

      ${ui.ledgerMode === 'cards' ? `
        <div class="center-cards-grid">
          ${rows.map((r, idx) => {
            const nonZeroCats = db.categories.filter(c => (r.vals[c.key] || 0) !== 0);
            return `
              <article class="center-card">
                <div class="cc-head">
                  <div class="flex-gap" style="align-items:flex-start;flex-wrap:nowrap;">
                    <span class="cc-rank num">${esc(r.center.code || idx + 1)}</span>
                    <div>
                      <div class="cc-name">${esc(r.center.name)}</div>
                      <div class="text-muted" style="font-size:11px;">${SEC_LABELS[r.center.section] || ''} ${r.center.policy === 'self' ? '• شراء ذاتي' : ''}</div>
                    </div>
                  </div>
                  <div style="text-align:left;">
                    <div class="cc-total num">${fmt(r.programTotal)}</div>
                    <div class="text-muted" style="font-size:10.5px;">إجمالي المصروف</div>
                  </div>
                </div>

                <div class="cc-chips">
                  ${nonZeroCats.length ? nonZeroCats.map(c => `
                    <button type="button" class="cc-chip" data-open-cell="${r.center.id}:${c.key}">
                      <span>${esc(c.name)}:</span>
                      <strong class="num">${fmt(r.vals[c.key])}</strong>
                      ${r.counts[c.key] > 1 ? `<span class="cell-pill">${r.counts[c.key]}</span>` : ''}
                    </button>
                  `).join('') : '<span class="text-muted" style="font-size:11.5px;">لا توجد حركات صرف مسجلة</span>'}
                </div>

                <div class="cc-footer">
                  <button type="button" class="btn btn-xs ${r.productionTotal > 0 ? 'btn-gold' : ''}" data-open-prod="${r.center.id}">
                    الإنتاج: <span class="num">${fmt(r.productionTotal)}</span>
                  </button>
                  <div class="flex-gap">
                    <button type="button" class="btn btn-xs" data-open-cell="${r.center.id}:work_custody">+ صرف</button>
                    <button type="button" class="btn btn-xs btn-primary" data-view-center="${r.center.id}">ملف المركز</button>
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="card">
          <div class="table-scroll">
            <table class="ledger">
              <thead>
                <tr>
                  <th>م</th>
                  <th class="sticky-col">الفرع / المركز</th>
                  ${prog.map(c => `<th>${esc(c.name)}</th>`).join('')}
                  <th style="background:#081F1A;">إجمالي المصروف</th>
                  <th class="th-gold">الإنتاج الشهري</th>
                  <th class="th-gold">الصافي</th>
                  <th class="th-gold">المصروف/الإنتاج</th>
                  ${supp.map(c => `<th class="th-sub">${esc(c.name)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, i) => `
                  <tr>
                    <td class="num">${esc(r.center.code || i + 1)}</td>
                    <td class="sticky-col"><strong style="cursor:pointer;color:var(--emerald-900);" data-view-center="${r.center.id}">${esc(r.center.name)}</strong></td>
                    ${prog.map(c => {
                      const v = r.vals[c.key] || 0, cnt = r.counts[c.key] || 0;
                      if (ui.inlineEdit && singleP && can('write')) return `<td><input type="number" class="inline-num" data-in-tx="${r.center.id}:${c.key}" value="${v}" /></td>`;
                      return `<td><button type="button" class="cell-btn" data-open-cell="${r.center.id}:${c.key}"><span class="num ${v === 0 ? 'cell-zero' : ''}">${fmt(v)}</span>${cnt > 1 ? `<span class="cell-pill">${cnt}</span>` : ''}</button></td>`;
                    }).join('')}
                    <td class="num" style="font-weight:800;background:var(--surface-2);">${fmt(r.programTotal)}</td>
                    <td>${ui.inlineEdit && singleP && can('write')
                      ? `<input type="number" class="inline-num" style="border-color:var(--gold);" data-in-pr="${r.center.id}" value="${r.productionTotal}" />`
                      : `<button type="button" class="cell-btn" data-open-prod="${r.center.id}"><span class="num text-gold" style="font-weight:800;">${fmt(r.productionTotal)}</span></button>`}</td>
                    <td class="num ${r.productionTotal > 0 ? (r.netBalance >= 0 ? 'text-success' : 'text-danger') : 'text-muted'}" style="font-weight:700;">${r.productionTotal > 0 ? fmt(r.netBalance) : '—'}</td>
                    <td class="num">${r.ratio !== null ? `<span class="badge ${r.ratio <= 85 ? 'b-success' : 'b-danger'}">${r.ratio}%</span>` : '—'}</td>
                    ${supp.map(c => {
                      const v = r.vals[c.key] || 0;
                      return `<td><button type="button" class="cell-btn" data-open-cell="${r.center.id}:${c.key}"><span class="num ${v === 0 ? 'cell-zero' : ''}">${fmt(v)}</span></button></td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td>—</td>
                  <td class="sticky-col">الإجمالي العام</td>
                  ${prog.map(c => `<td class="num">${fmt(matrix.totals.byCat[c.key] || 0)}</td>`).join('')}
                  <td class="num">${fmt(matrix.totals.progTotal)}</td>
                  <td class="num">${fmt(matrix.totals.prodTotal)}</td>
                  <td class="num">${fmt(matrix.totals.netBalance)}</td>
                  <td class="num">${matrix.totals.ratio !== null ? matrix.totals.ratio + '%' : '—'}</td>
                  ${supp.map(c => `<td class="num">${fmt(matrix.totals.byCat[c.key] || 0)}</td>`).join('')}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `}

      <!-- RECONCILIATION CARD -->
      <div class="card" style="margin-top:12px;">
        <div class="card-head"><h3 class="card-title">التسوية المالية والملاحظات التنظيمية</h3></div>
        <div class="card-body grid-2">
          <div>
            <div class="flex-between" style="padding:6px 0;border-bottom:1px solid var(--border);"><span>المبلغ بحسب الجدول (46 بنداً)</span><strong class="num">${fmt(matrix.totals.mainTotal)} ر.ي</strong></div>
            <div class="flex-between" style="padding:6px 0;border-bottom:1px solid var(--border);">
              <span>المبلغ المصروف فعلياً</span>
              ${singleP && can('write') ? `<div class="flex-gap"><input id="recon-val" type="number" class="inline-num" style="width:125px;" value="${matrix.totals.disbursed}"/><button type="button" id="recon-save" class="btn btn-xs btn-primary">حفظ</button></div>` : `<strong class="num">${fmt(matrix.totals.disbursed)} ر.ي</strong>`}
            </div>
            <div class="flex-between" style="padding:6px 0;"><span>الرصيد</span><strong class="num ${matrix.totals.reconBalance < 0 ? 'text-danger' : 'text-success'}">${fmt(matrix.totals.reconBalance)} ر.ي</strong></div>
          </div>
          <div>
            <div class="flex-between" style="margin-bottom:6px;"><strong style="font-size:12.5px;">الملاحظات التنظيمية</strong>${singleP && can('write') ? '<button type="button" id="note-save" class="btn btn-xs">حفظ</button>' : ''}</div>
            <textarea id="period-note" class="textarea" rows="3" ${singleP && can('write') ? '' : 'readonly'}>${esc(singleP ? singleP.notes : matrix.periods.map(p => p.notes).filter(Boolean).join('\n'))}</textarea>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-lmode]').forEach(b => b.onclick = () => { ui.ledgerMode = b.dataset.lmode; renderApp(); });
    document.getElementById('l-search').oninput = e => { ui.search = e.target.value; renderApp(); };
    document.getElementById('l-sec').onchange = e => { ui.sectionFilter = e.target.value; renderApp(); };
    document.getElementById('l-csv').onclick = () => exportCsv(matrix);
    const bulkBtn = document.getElementById('l-bulk');
    if (bulkBtn) bulkBtn.onclick = () => {
      ui.bulkPid = singleP ? singleP.id : (ui.periodId || db.periods[0]?.id);
      ui.entryType = 'bulk';
      switchTab('entry');
    };
    const inBtn = document.getElementById('l-inline');
    if (inBtn) inBtn.onclick = () => { ui.inlineEdit = !ui.inlineEdit; renderApp(); };

    root.querySelectorAll('[data-open-cell]').forEach(b => b.onclick = () => { const [cid, k] = b.dataset.openCell.split(':'); openCellSheet(Number(cid), k); });
    root.querySelectorAll('[data-open-prod]').forEach(b => b.onclick = () => openProdSheet(Number(b.dataset.openProd)));
    root.querySelectorAll('[data-view-center]').forEach(b => b.onclick = () => { ui.centerViewId = Number(b.dataset.viewCenter); ui.analyticsSub = 'center'; switchTab('analytics'); });

    root.querySelectorAll('[data-in-tx]').forEach(inp => inp.onchange = () => {
      const [cid, k] = inp.dataset.inTx.split(':'), val = Number(inp.value || 0);
      db.transactions = db.transactions.filter(t => !(t.periodId === singleP.id && t.centerId === Number(cid) && t.catKey === k));
      if (val !== 0) db.transactions.unshift({ id: db.nextId++, periodId: singleP.id, centerId: Number(cid), catKey: k, amount: val, date: today(), time: nowTime(), desc: 'تعديل مباشر في الجدول', ref: '', user: ui.user.name });
      logAudit(`تعديل مباشر في الجدول (${fmt(val)})`); saveDb(); toast('تم الحفظ المباشر'); renderApp();
    });
    root.querySelectorAll('[data-in-pr]').forEach(inp => inp.onchange = () => {
      const cid = Number(inp.dataset.inPr), val = Number(inp.value || 0);
      const replaced = upsertProduction(db, {
        periodId: singleP.id,
        centerId: cid,
        amount: val,
        qty: 0,
        unit: 'ر.ي',
        date: today(),
        time: nowTime(),
        desc: `إنتاج إلى تاريخ ${today()} — تعديل مباشر في الجدول`,
        user: ui.user.name
      });
      saveDb();
      toast(replaced > 0 ? `تم إلغاء الإنتاج السابق (${fmt(replaced)}) وحفظ الإنتاج الجديد` : 'تم حفظ الإنتاج الشهري');
      renderApp();
    });

    const rs = document.getElementById('recon-save');
    if (rs && singleP) rs.onclick = () => { singleP.disbursed = Number(document.getElementById('recon-val').value || 0); saveDb(); toast('تم تحديث المبلغ المصروف'); renderApp(); };
    const ns = document.getElementById('note-save');
    if (ns && singleP) ns.onclick = () => { singleP.notes = document.getElementById('period-note').value; saveDb(); toast('تم حفظ الملاحظة'); };
  }

  // ==================== VIEW 3: BULK TABLE ENTRY & STANDALONE ENTRY ====================
  function renderEntry(root) {
    const activePid = ui.bulkPid && db.periods.some(p => p.id === ui.bulkPid)
      ? ui.bulkPid
      : (ui.periodId && db.periods.some(p => p.id === ui.periodId) ? ui.periodId : db.periods[0]?.id);
    ui.bulkPid = activePid;
    const bulkPeriod = db.periods.find(p => p.id === activePid) || db.periods[0];
    const recent = db.transactions.slice(0, 20);
    const progCats = db.categories.filter(c => c.group === 'program');
    const coreKeys = ['work_custody', 'admin_payroll', 'diesel'];

    let visibleCats = progCats;
    let showProdCol = true;
    if (ui.bulkCols === 'core') {
      visibleCats = progCats.filter(c => coreKeys.includes(c.key));
      showProdCol = true;
    } else if (ui.bulkCols === 'prod_only') {
      visibleCats = [];
      showProdCol = true;
    } else if (ui.bulkCols !== 'all') {
      const one = db.categories.find(c => c.key === ui.bulkCols);
      visibleCats = one ? [one] : progCats;
      showProdCol = false;
    }

    const bulkMat = bulkPeriod ? computeMatrix([bulkPeriod]) : { rows: [], totals: { progTotal: 0, prodTotal: 0, byCat: {} } };
    const bulkRows = bulkMat.rows.filter(r => {
      if (ui.bulkSec === 'main_proc' && r.center.section === 'admin_extra') return false;
      if (ui.bulkSec === 'main' && r.center.section !== 'main') return false;
      if (ui.bulkSec === 'procurement' && r.center.section !== 'procurement') return false;
      if (ui.bulkSec === 'admin_extra' && r.center.section !== 'admin_extra') return false;
      if (ui.bulkSearch && !r.center.name.includes(ui.bulkSearch.trim())) return false;
      return true;
    });

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div class="segmented" style="width:100%;display:grid;grid-template-columns:1.25fr 1fr 1fr;">
            <button type="button" class="seg-btn ${ui.entryType === 'bulk' ? 'active' : ''}" data-etype="bulk">✎ إدخال جماعي بالجدول</button>
            <button type="button" class="seg-btn ${ui.entryType === 'tx' ? 'active' : ''}" data-etype="tx">سند صرف منفرد</button>
            <button type="button" class="seg-btn ${ui.entryType === 'prod' ? 'active' : ''}" data-etype="prod">إنتاج شهري</button>
          </div>
        </div>
        <div class="card-body">
          ${!can('write') ? '<div class="insight-card warning">صلاحيتك الحالية للعرض فقط ولا تسمح بإضافة أو تعديل القيود.</div>' : ui.entryType === 'bulk' ? `
            ${ui.undoSnapshot ? `
              <div class="flex-between" style="margin-bottom:10px;padding:9px 12px;background:var(--gold-soft);border:1px solid var(--gold);border-radius:10px;">
                <span style="font-size:12px;font-weight:700;">تم حفظ نسخة أمان تلقائية قبل آخر عملية حفظ جماعي</span>
                <button type="button" id="bk-undo" class="btn btn-xs btn-danger">↺ تراجع واستعادة</button>
              </div>
            ` : ''}

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:10px;">
              <div class="field" style="margin:0;">
                <label>الشهر / الفترة المستهدفة</label>
                <div class="flex-gap" style="flex-wrap:nowrap;">
                  <select id="bk-pid" class="select" style="flex:1;">${db.periods.map(p => `<option value="${p.id}" ${p.id === activePid ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
                  <button type="button" id="bk-add-p" class="btn btn-sm btn-gold" title="إضافة شهر أو سنة جديدة">+ شهر</button>
                </div>
              </div>
              <div class="field" style="margin:0;">
                <label>نطاق المراكز المعروضة</label>
                <select id="bk-sec" class="select">
                  <option value="main_proc" ${ui.bulkSec === 'main_proc' ? 'selected' : ''}>مراكز الصيانة والمشتريات (46)</option>
                  <option value="all" ${ui.bulkSec === 'all' ? 'selected' : ''}>الجدول بالكامل مع البدلات (${db.centers.length})</option>
                  <option value="main" ${ui.bulkSec === 'main' ? 'selected' : ''}>مراكز الصيانة فقط</option>
                  <option value="procurement" ${ui.bulkSec === 'procurement' ? 'selected' : ''}>مشتريات ومشاريع فقط</option>
                  <option value="admin_extra" ${ui.bulkSec === 'admin_extra' ? 'selected' : ''}>بدلات وإدارة عامة فقط</option>
                </select>
              </div>
              <div class="field" style="margin:0;">
                <label>الأعمدة المعروضة للإدخال</label>
                <select id="bk-cols" class="select">
                  <option value="all" ${ui.bulkCols === 'all' ? 'selected' : ''}>كل بنود الصرف + الإنتاج</option>
                  <option value="core" ${ui.bulkCols === 'core' ? 'selected' : ''}>البنود الأساسية (عهدة/إداري/ديزل) + إنتاج</option>
                  <option value="prod_only" ${ui.bulkCols === 'prod_only' ? 'selected' : ''}>عمود الإنتاج الشهري فقط</option>
                  ${db.categories.map(c => `<option value="${c.key}" ${ui.bulkCols === c.key ? 'selected' : ''}>بند واحد: ${esc(c.name)}</option>`).join('')}
                </select>
              </div>
              <div class="field" style="margin:0;">
                <label>بحث سريع عن مركز</label>
                <input id="bk-search" class="input" placeholder="اكتب اسم المركز..." value="${esc(ui.bulkSearch)}" />
              </div>
            </div>

            <div class="grid-3" style="margin-bottom:10px;">
              <div class="field" style="margin:0;">
                <label>طريقة الحفظ</label>
                <select id="bk-mode" class="select">
                  <option value="modified" ${ui.bulkMode === 'modified' ? 'selected' : ''}>تحديث الخلايا المعدّلة فقط (آمن)</option>
                  <option value="replace" ${ui.bulkMode === 'replace' ? 'selected' : ''}>تفريغ واستبدال كامل مصروفات المراكز المعروضة</option>
                </select>
              </div>
              <div class="field" style="margin:0;">
                <label>تاريخ التوثيق</label>
                <input id="bk-date" type="date" class="input" value="${today()}" />
              </div>
              <div class="field" style="margin:0;">
                <label>وصف / مرجع الإدخال الجماعي</label>
                <input id="bk-desc" class="input" value="إدخال جماعي مباشر في جدول ${esc(bulkPeriod?.label || '')}" />
              </div>
            </div>

            <div class="insight-card info" style="margin-bottom:10px;padding:9px 12px;font-size:12px;">
              <strong>تلميح ذكي:</strong> فرّغ المبالغ مباشرة في أي خانة — يمكنك كتابة مبلغ واحد (مثل <code>1500000</code>) أو جمع عدة دفعات (مثل <code>1000000+500000</code>) وسيحسب الجدول الإجماليات فورياً ويفكّك الدفعات عند الحفظ!
            </div>

            <div class="flex-between" style="padding:8px 12px;border-radius:10px;background:var(--emerald-soft);margin-bottom:10px;font-size:12.5px;">
              <span>إجمالي المصروف المعروض: <strong id="bk-grand" class="num" style="font-size:14.5px;color:var(--emerald-900);">${fmt(bulkRows.reduce((s, r) => s + visibleCats.reduce((a, c) => a + (r.vals[c.key] || 0), 0), 0))}</strong> ${esc(db.settings?.currency || 'ر.ي')}</span>
              ${showProdCol ? `<span>إجمالي الإنتاج: <strong id="bk-prod-grand" class="num text-gold" style="font-size:14.5px;">${fmt(bulkRows.reduce((s, r) => s + (r.productionTotal || 0), 0))}</strong></span>` : ''}
              <span class="badge b-gold">الخلايا المعدّلة: <strong id="bk-mod-cnt" class="num">0</strong></span>
            </div>

            <div class="table-scroll" style="max-height:54vh;">
              <table class="ledger" id="bk-table">
                <thead>
                  <tr>
                    <th>م</th>
                    <th class="sticky-col">الفرع / المركز</th>
                    ${visibleCats.map(c => `<th>${esc(c.name)}</th>`).join('')}
                    ${visibleCats.length ? '<th style="background:#081F1A;">إجمالي الصف</th>' : ''}
                    ${showProdCol ? '<th class="th-gold">الإنتاج الشهري</th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${bulkRows.map((r, idx) => {
                    const rowVisSum = visibleCats.reduce((s, c) => s + (r.vals[c.key] || 0), 0);
                    return `
                      <tr data-bk-row="${r.center.id}">
                        <td class="num">${esc(r.center.code || idx + 1)}</td>
                        <td class="sticky-col"><strong style="font-size:12.5px;">${esc(r.center.name)}</strong></td>
                        ${visibleCats.map(c => {
                          const v = r.vals[c.key] || 0;
                          return `<td><input type="text" inputmode="decimal" class="bulk-cell" data-bk-cid="${r.center.id}" data-bk-key="${c.key}" data-orig="${v}" value="${v === 0 ? '' : v}" placeholder="0" /></td>`;
                        }).join('')}
                        ${visibleCats.length ? `<td class="num" data-bk-rtot="${r.center.id}" style="font-weight:800;background:var(--surface-2);">${fmt(rowVisSum)}</td>` : ''}
                        ${showProdCol ? `<td><input type="text" inputmode="decimal" class="bulk-cell prod-cell" data-bk-cid="${r.center.id}" data-bk-key="__prod__" data-orig="${r.productionTotal || 0}" value="${r.productionTotal ? r.productionTotal : ''}" placeholder="0" /></td>` : ''}
                      </tr>
                    `;
                  }).join('')}
                </tbody>
                <tfoot>
                  <tr>
                    <td>—</td>
                    <td class="sticky-col">الإجمالي (${bulkRows.length})</td>
                    ${visibleCats.map(c => `<td class="num" data-bk-ctot="${c.key}">${fmt(bulkRows.reduce((s, r) => s + (r.vals[c.key] || 0), 0))}</td>`).join('')}
                    ${visibleCats.length ? `<td class="num" id="bk-foot-grand">${fmt(bulkRows.reduce((s, r) => s + visibleCats.reduce((a, c) => a + (r.vals[c.key] || 0), 0), 0))}</td>` : ''}
                    ${showProdCol ? `<td class="num" data-bk-ctot="__prod__" style="color:#F3CE82;">${fmt(bulkRows.reduce((s, r) => s + (r.productionTotal || 0), 0))}</td>` : ''}
                  </tr>
                </tfoot>
              </table>
            </div>

            <div class="bulk-action-bar">
              <div class="flex-gap">
                <button type="button" id="bk-save" class="btn btn-primary" style="padding:10px 18px;">💾 حفظ الإدخالات الجماعية</button>
                <button type="button" id="bk-clear-grid" class="btn btn-danger btn-sm">🧹 تفريغ / تصفير الجدول المعروض</button>
                <button type="button" id="bk-reset-grid" class="btn btn-sm">↺ استرجاع القيم الحالية</button>
              </div>
              <span class="text-muted" style="font-size:11.5px;">الحفظ يتم دفعة واحدة مع نسخة أمان تلقائية</span>
            </div>
          ` : ui.entryType === 'tx' ? `
            <form id="e-tx-form">
              <div class="grid-2">
                <div class="field"><label>الفترة المالية</label><select id="et-p" class="select">${db.periods.map(p => `<option value="${p.id}" ${p.id === activePid ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
                <div class="field"><label>الفرع / المركز</label><select id="et-c" class="select">${db.centers.map(c => `<option value="${c.id}">${esc(c.code)} — ${esc(c.name)}</option>`).join('')}</select></div>
              </div>
              <div class="grid-2">
                <div class="field"><label>نوع العهدة / بند الصرف</label><select id="et-k" class="select">${db.categories.map(c => `<option value="${c.key}">${esc(c.name)} (${esc(c.unit)})</option>`).join('')}</select></div>
                <div class="field"><label>المبلغ</label><input id="et-a" type="number" step="any" class="input" required placeholder="مثال: 1500000" /></div>
              </div>
              <div class="grid-3">
                <div class="field"><label>التاريخ</label><input id="et-d" type="date" class="input" value="${today()}" required /></div>
                <div class="field"><label>الوقت</label><input id="et-t" type="time" class="input" value="${nowTime()}" required /></div>
                <div class="field"><label>رقم السند / المرجع</label><input id="et-r" class="input" placeholder="اختياري" /></div>
              </div>
              <div class="field"><label>وصف المبلغ وتفاصيل الصرف</label><textarea id="et-desc" class="textarea" rows="3" required placeholder="اكتب وصف السند ليُحفظ مع الوقت والتاريخ..."></textarea></div>
              <button type="submit" class="btn btn-primary" style="width:100%;padding:12px;">حفظ سند الصرف وتوثيقه</button>
            </form>
          ` : `
            <form id="e-pr-form">
              <div class="grid-2">
                <div class="field"><label>الفترة المالية</label><select id="ep-p" class="select">${db.periods.map(p => `<option value="${p.id}" ${p.id === activePid ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
                <div class="field"><label>الفرع / المركز</label><select id="ep-c" class="select">${db.centers.map(c => `<option value="${c.id}">${esc(c.code)} — ${esc(c.name)}</option>`).join('')}</select></div>
              </div>
              <div class="grid-3">
                <div class="field"><label>قيمة الإنتاج الشهري (ر.ي)</label><input id="ep-a" type="number" step="any" class="input" required placeholder="قيمة المستخلص" /></div>
                <div class="field"><label>الكمية</label><input id="ep-q" type="number" step="any" class="input" value="0" /></div>
                <div class="field"><label>الوحدة</label><select id="ep-u" class="select"><option>م²</option><option>م³</option><option>طن</option><option>كم</option></select></div>
              </div>
              <div class="grid-2">
                <div class="field"><label>التاريخ</label><input id="ep-d" type="date" class="input" value="${today()}" /></div>
                <div class="field"><label>الوقت</label><input id="ep-t" type="time" class="input" value="${nowTime()}" /></div>
              </div>
              <div class="field"><label>وصف أعمال الإنتاج الشهري</label><textarea id="ep-desc" class="textarea" rows="3" required placeholder="أعمال السفلتة والترقيع والصيانة المنجزة..."></textarea></div>
              <button type="submit" class="btn btn-gold" style="width:100%;padding:12px;">حفظ الإنتاج الشهري</button>
            </form>
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">أحدث الحركات الموثّقة بالتاريخ والوقت</h3></div>
        <div class="card-body">
          ${recent.length ? recent.map(t => {
            const cn = db.centers.find(c => c.id === t.centerId)?.name || '—';
            const kn = db.categories.find(c => c.key === t.catKey)?.name || t.catKey;
            return `
              <div class="flex-between" style="padding:9px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
                <div><strong>${esc(cn)}</strong> <span class="badge b-info">${esc(kn)}</span><div class="text-muted" style="font-size:11.5px;">${esc(t.desc)}</div></div>
                <div style="text-align:left;"><strong class="num">${fmt(t.amount)}</strong><div class="text-muted num" style="font-size:10.5px;">${t.date} ${t.time}</div></div>
              </div>
            `;
          }).join('') : '<p class="text-muted" style="font-size:12.5px;">لا توجد حركات صرف مسجلة بعد.</p>'}
        </div>
      </div>
    `;

    root.querySelectorAll('[data-etype]').forEach(b => b.onclick = () => { ui.entryType = b.dataset.etype; renderApp(); });

    // Wire Bulk Table Entry events
    if (ui.entryType === 'bulk' && can('write')) {
      const pidSel = document.getElementById('bk-pid');
      if (pidSel) pidSel.onchange = e => {
        ui.bulkPid = Number(e.target.value);
        ui.periodId = ui.bulkPid;
        ui.scope = 'monthly';
        const p = db.periods.find(x => x.id === ui.bulkPid);
        if (p) ui.year = p.year;
        renderApp();
      };
      const addPBtn = document.getElementById('bk-add-p');
      if (addPBtn) addPBtn.onclick = () => openAddPeriodSheet(p => { if (p) ui.bulkPid = p.id; });
      const secSel = document.getElementById('bk-sec');
      if (secSel) secSel.onchange = e => { ui.bulkSec = e.target.value; renderApp(); };
      const colSel = document.getElementById('bk-cols');
      if (colSel) colSel.onchange = e => { ui.bulkCols = e.target.value; renderApp(); };
      const modeSel = document.getElementById('bk-mode');
      if (modeSel) modeSel.onchange = e => { ui.bulkMode = e.target.value; };
      const srch = document.getElementById('bk-search');
      if (srch) srch.oninput = e => { ui.bulkSearch = e.target.value; renderApp(); };

      const bkUndo = document.getElementById('bk-undo');
      if (bkUndo) bkUndo.onclick = () => {
        if (!ui.undoSnapshot) return;
        db = JSON.parse(ui.undoSnapshot);
        ui.undoSnapshot = null;
        saveDb();
        toast('تم التراجع واستعادة النسخة السابقة بنجاح ✓');
        renderApp();
      };

      const recalcBulkTotals = () => {
        const table = document.getElementById('bk-table');
        if (!table) return;
        const colSums = {};
        let grandExp = 0;
        let grandProd = 0;
        let modCount = 0;

        table.querySelectorAll('tbody tr[data-bk-row]').forEach(tr => {
          const cid = tr.dataset.bkRow;
          let rowExp = 0;
          tr.querySelectorAll('input.bulk-cell').forEach(inp => {
            const key = inp.dataset.bkKey;
            const orig = Number(inp.dataset.orig || 0);
            const parsed = parseCellExpr(inp.value);
            if (!parsed.valid) {
              inp.classList.add('cleared');
              inp.classList.remove('modified');
              return;
            }
            inp.classList.remove('cleared');
            const isMod = Math.round(parsed.sum) !== Math.round(orig) || parsed.parts.length > 1;
            inp.classList.toggle('modified', isMod);
            if (isMod) modCount++;
            colSums[key] = (colSums[key] || 0) + parsed.sum;
            if (key === '__prod__') grandProd += parsed.sum;
            else rowExp += parsed.sum;
          });
          grandExp += rowExp;
          const rCell = tr.querySelector(`[data-bk-rtot="${cid}"]`);
          if (rCell) rCell.textContent = fmt(rowExp);
        });

        table.querySelectorAll('[data-bk-ctot]').forEach(td => {
          const k = td.dataset.bkCtot;
          td.textContent = fmt(colSums[k] || 0);
        });
        const fg = document.getElementById('bk-foot-grand');
        if (fg) fg.textContent = fmt(grandExp);
        const bg = document.getElementById('bk-grand');
        if (bg) bg.textContent = fmt(grandExp);
        const pg = document.getElementById('bk-prod-grand');
        if (pg) pg.textContent = fmt(grandProd);
        const mc = document.getElementById('bk-mod-cnt');
        if (mc) mc.textContent = String(modCount);
      };

      const table = document.getElementById('bk-table');
      if (table) {
        table.addEventListener('input', e => {
          if (e.target && e.target.classList.contains('bulk-cell')) recalcBulkTotals();
        });
      }

      const clearBtn = document.getElementById('bk-clear-grid');
      if (clearBtn) clearBtn.onclick = () => {
        if (!table) return;
        table.querySelectorAll('input.bulk-cell').forEach(inp => { inp.value = ''; });
        recalcBulkTotals();
        toast('تم تفريغ جميع خانات الجدول المعروض — أدخل القيم الجديدة أو اضغط «حفظ» لاعتماد التصفير');
      };

      const resetBtn = document.getElementById('bk-reset-grid');
      if (resetBtn) resetBtn.onclick = () => { renderApp(); toast('تمت استعادة القيم المحفوظة'); };

      const saveBtn = document.getElementById('bk-save');
      if (saveBtn && bulkPeriod) saveBtn.onclick = () => {
        if (!table) return;
        const inputs = [...table.querySelectorAll('input.bulk-cell')];
        for (const inp of inputs) {
          const parsed = parseCellExpr(inp.value);
          if (!parsed.valid) {
            inp.focus();
            toast('توجد صيغة رقمية غير صحيحة في إحدى الخلايا — استخدم أرقاماً أو + و - فقط', 'error');
            return;
          }
        }
        const mode = document.getElementById('bk-mode')?.value || 'modified';
        const dt = document.getElementById('bk-date')?.value || today();
        const tm = nowTime();
        const baseDesc = (document.getElementById('bk-desc')?.value || '').trim() || `إدخال جماعي مباشر — ${bulkPeriod.label}`;

        ui.undoSnapshot = JSON.stringify(db);
        let updatedCells = 0;
        let writtenTx = 0;
        let updatedProd = 0;

        if (mode === 'replace') {
          const visCids = new Set(bulkRows.map(r => r.center.id));
          const visCatKeys = new Set(visibleCats.map(c => c.key));
          db.transactions = db.transactions.filter(t => !(t.periodId === bulkPeriod.id && visCids.has(t.centerId) && visCatKeys.has(t.catKey)));
          if (showProdCol) {
            db.productions = db.productions.filter(p => !(p.periodId === bulkPeriod.id && visCids.has(p.centerId)));
          }
        }

        for (const inp of inputs) {
          const cid = Number(inp.dataset.bkCid);
          const key = inp.dataset.bkKey;
          const orig = Number(inp.dataset.orig || 0);
          const parsed = parseCellExpr(inp.value);
          const isMod = Math.round(parsed.sum) !== Math.round(orig) || parsed.parts.length > 1;
          if (mode === 'modified' && !isMod) continue;

          if (key === '__prod__') {
            if (mode === 'replace' && parsed.sum === 0) continue;
            upsertProduction(db, {
              periodId: bulkPeriod.id,
              centerId: cid,
              amount: parsed.sum,
              qty: 0,
              unit: db.settings?.currency || 'ر.ي',
              date: dt,
              time: tm,
              desc: `${baseDesc} (الإنتاج إلى تاريخ ${dt})`,
              user: ui.user.name,
              silent: true
            });
            updatedProd++;
            updatedCells++;
          } else {
            if (mode === 'modified') {
              db.transactions = db.transactions.filter(t => !(t.periodId === bulkPeriod.id && t.centerId === cid && t.catKey === key));
            }
            const catName = db.categories.find(c => c.key === key)?.name || key;
            const parts = parsed.parts.length ? parsed.parts : (parsed.sum !== 0 ? [parsed.sum] : []);
            parts.forEach((amt, idx) => {
              db.transactions.unshift({
                id: db.nextId++,
                periodId: bulkPeriod.id,
                centerId: cid,
                catKey: key,
                amount: amt,
                date: dt,
                time: tm,
                ref: `BLK-${bulkPeriod.year}${String(bulkPeriod.month).padStart(2, '0')}`,
                desc: parts.length > 1 ? `${baseDesc} — ${catName} (دفعة ${idx + 1}/${parts.length})` : `${baseDesc} — ${catName}`,
                user: ui.user.name
              });
              writtenTx++;
            });
            if (isMod || parts.length > 0) updatedCells++;
          }
        }

        if (updatedCells === 0 && mode === 'modified') {
          ui.undoSnapshot = null;
          toast('لا توجد خلايا معدّلة للحفظ');
          return;
        }
        logAudit(`حفظ إدخال جماعي في جدول ${bulkPeriod.label}: ${updatedCells} خلية (${writtenTx} دفعة صرف، ${updatedProd} إنتاج)`);
        saveDb();
        toast(`تم حفظ الإدخالات الجماعية بنجاح (${updatedCells} خلية، ${writtenTx} دفعة صرف) ✓`);
        renderApp();
      };
    }

    const f1 = document.getElementById('e-tx-form');
    if (f1) f1.onsubmit = e => {
      e.preventDefault();
      const amt = Number(document.getElementById('et-a').value);
      db.transactions.unshift({
        id: db.nextId++, periodId: Number(document.getElementById('et-p').value),
        centerId: Number(document.getElementById('et-c').value), catKey: document.getElementById('et-k').value,
        amount: amt, date: document.getElementById('et-d').value, time: document.getElementById('et-t').value,
        ref: document.getElementById('et-r').value, desc: document.getElementById('et-desc').value, user: ui.user.name
      });
      logAudit(`إدخال سند صرف مستقل بمبلغ ${fmt(amt)}`); saveDb(); toast('تم حفظ السند وتوثيقه بنجاح'); renderApp();
    };
    const f2 = document.getElementById('e-pr-form');
    if (f2) f2.onsubmit = e => {
      e.preventDefault();
      const amt = Number(document.getElementById('ep-a').value);
      const replaced = upsertProduction(db, {
        periodId: Number(document.getElementById('ep-p').value),
        centerId: Number(document.getElementById('ep-c').value),
        amount: amt,
        qty: Number(document.getElementById('ep-q').value || 0),
        unit: document.getElementById('ep-u').value,
        date: document.getElementById('ep-d').value,
        time: document.getElementById('ep-t').value,
        desc: document.getElementById('ep-desc').value,
        user: ui.user.name
      });
      saveDb(); toast(replaced ? 'تم إلغاء الإنتاج السابق وحفظ الجديد للشهر' : 'تم تسجيل الإنتاج الشهري إلى تاريخه'); renderApp();
    };
  }

  // ==================== VIEW 4: ANALYTICS (COMPARISONS + CHARTS + CENTER VIEW) ====================
  function renderAnalytics(root, matrix, summary) {
    root.innerHTML = `
      <div style="margin-bottom:12px;">
        <div class="segmented" style="width:100%;display:grid;grid-template-columns:repeat(3,1fr);">
          <button type="button" class="seg-btn ${ui.analyticsSub === 'compare' ? 'active' : ''}" data-asub="compare">المقارنات التحليلية</button>
          <button type="button" class="seg-btn ${ui.analyticsSub === 'charts' ? 'active' : ''}" data-asub="charts">الرسوم المتعددة</button>
          <button type="button" class="seg-btn ${ui.analyticsSub === 'center' ? 'active' : ''}" data-asub="center">ملف المركز</button>
        </div>
      </div>
      <div id="an-stage"></div>
    `;
    root.querySelectorAll('[data-asub]').forEach(b => b.onclick = () => { ui.analyticsSub = b.dataset.asub; renderApp(); });

    const stage = document.getElementById('an-stage');
    if (ui.analyticsSub === 'compare') {
      const sortedPeriods = [...db.periods].sort((a, b) => (a.year - b.year) || (a.month - b.month));
      const buckets = [];
      if (ui.cmpGran === 'monthly') {
        sortedPeriods.forEach(p => buckets.push({ key: `M_${p.id}`, label: p.label, periods: [p] }));
      } else if (ui.cmpGran === 'quarterly') {
        const ys = [...new Set(sortedPeriods.map(p => p.year))];
        ys.forEach(y => [1, 2, 3, 4].forEach(q => {
          const ps = sortedPeriods.filter(p => p.year === y && p.month >= (q - 1) * 3 + 1 && p.month <= q * 3);
          if (ps.length) buckets.push({ key: `Q${q}_${y}`, label: `الربع ${q} (${y})`, periods: ps });
        }));
      } else if (ui.cmpGran === 'semiannual') {
        const ys = [...new Set(sortedPeriods.map(p => p.year))];
        ys.forEach(y => [1, 2].forEach(h => {
          const ps = sortedPeriods.filter(p => p.year === y && (h === 1 ? p.month <= 6 : p.month >= 7));
          if (ps.length) buckets.push({ key: `H${h}_${y}`, label: `النصف ${h === 1 ? 'الأول' : 'الثاني'} (${y})`, periods: ps });
        }));
      } else {
        const ys = [...new Set(sortedPeriods.map(p => p.year))];
        ys.forEach(y => buckets.push({ key: `Y_${y}`, label: `السنة ${y}`, periods: sortedPeriods.filter(p => p.year === y) }));
      }

      const bucketMats = buckets.map(b => ({ ...b, mat: computeMatrix(b.periods, ui.cmpCenters) }));
      const centerMap = new Map();
      bucketMats.forEach(bm => {
        bm.mat.rows.forEach(r => {
          if (!centerMap.has(r.center.id)) centerMap.set(r.center.id, { center: r.center, byB: {}, totalExp: 0, totalProd: 0 });
          const item = centerMap.get(r.center.id);
          item.byB[bm.key] = { exp: r.programTotal, prod: r.productionTotal };
          item.totalExp += r.programTotal;
          item.totalProd += r.productionTotal;
        });
      });

      const metric = ui.cmpMetric || 'both'; // both | prod | exp
      const allCompRows = [...centerMap.values()]
        .filter(x => x.totalExp > 0 || x.totalProd > 0)
        .sort((a, b) => metric === 'exp' ? (b.totalExp - a.totalExp) : (b.totalProd - a.totalProd || b.totalExp - a.totalExp));
      const top = allCompRows.slice(0, 12);
      const hasMulti = bucketMats.length >= 2;
      const lastB = bucketMats[bucketMats.length - 1];
      const prevB = hasMulti ? bucketMats[bucketMats.length - 2] : null;
      const getVal = (b, r) => metric === 'exp' ? (r.byB[b.key]?.exp || 0) : (r.byB[b.key]?.prod || 0);
      const getBTot = (b) => metric === 'exp' ? b.mat.totals.mainTotal : b.mat.totals.prodTotal;

      stage.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">المقارنة التحليلية (${ui.cmpCenters.length ? ui.cmpCenters.length + ' مراكز محددة' : 'جميع المراكز'})</h2>
            <div class="flex-gap">
              <select id="cm-metric" class="select" style="width:auto;padding:6px 10px;border-color:var(--gold);font-weight:700;">
                <option value="both" ${metric === 'both' ? 'selected' : ''}>الإنتاج والمصروفات معاً</option>
                <option value="prod" ${metric === 'prod' ? 'selected' : ''}>الإنتاج الشهري (يونيو–ديسمبر)</option>
                <option value="exp" ${metric === 'exp' ? 'selected' : ''}>المصروفات والعهد فقط</option>
              </select>
              <select id="cm-gran" class="select" style="width:auto;padding:6px 10px;">
                <option value="monthly" ${ui.cmpGran === 'monthly' ? 'selected' : ''}>مقارنة شهرية</option>
                <option value="quarterly" ${ui.cmpGran === 'quarterly' ? 'selected' : ''}>مقارنة ربع سنوية</option>
                <option value="semiannual" ${ui.cmpGran === 'semiannual' ? 'selected' : ''}>مقارنة نصف سنوية</option>
                <option value="annual" ${ui.cmpGran === 'annual' ? 'selected' : ''}>مقارنة سنوية</option>
              </select>
              <select id="cm-type" class="select" style="width:auto;padding:6px 10px;">
                <option value="bar" ${ui.cmpChartType === 'bar' ? 'selected' : ''}>أعمدة مقارنة</option>
                <option value="horizontalBar" ${ui.cmpChartType === 'horizontalBar' ? 'selected' : ''}>أعمدة أفقية</option>
                <option value="line" ${ui.cmpChartType === 'line' ? 'selected' : ''}>خطي</option>
                <option value="area" ${ui.cmpChartType === 'area' ? 'selected' : ''}>مساحي</option>
                <option value="radar" ${ui.cmpChartType === 'radar' ? 'selected' : ''}>راداري</option>
              </select>
              <button type="button" id="cm-pick" class="btn btn-sm btn-primary">تحديد مراكز</button>
            </div>
          </div>

          ${hasMulti ? `
            <div class="card-body" style="padding-bottom:4px;">
              <div class="grid-3">
                <div class="insight-card"><div class="text-muted" style="font-size:11px;">${metric === 'exp' ? 'مصروفات' : 'إنتاج'} ${esc(prevB.label)}</div><strong class="num ${metric === 'exp' ? '' : 'text-gold'}" style="font-size:17px;">${fmt(getBTot(prevB))} ر.ي</strong></div>
                <div class="insight-card"><div class="text-muted" style="font-size:11px;">${metric === 'exp' ? 'مصروفات' : 'إنتاج'} ${esc(lastB.label)}</div><strong class="num ${metric === 'exp' ? '' : 'text-gold'}" style="font-size:17px;">${fmt(getBTot(lastB))} ر.ي</strong></div>
                ${(() => {
                  const diff = getBTot(lastB) - getBTot(prevB);
                  const pct = getBTot(prevB) > 0 ? ((diff / getBTot(prevB)) * 100).toFixed(1) : '0.0';
                  const isGood = metric === 'exp' ? diff <= 0 : diff >= 0;
                  return `<div class="insight-card ${isGood ? 'success' : 'warning'}"><div class="text-muted" style="font-size:11px;">الفارق (${esc(lastB.label)} − ${esc(prevB.label)})</div><strong class="num ${isGood ? 'text-success' : 'text-danger'}" style="font-size:17px;">${fmt(diff)} ر.ي (\u2066${pct}%\u2069)</strong></div>`;
                })()}
              </div>
            </div>
          ` : ''}

          <div class="chart-box">
            <canvas id="an-cmp-c" class="chart-canvas" data-h="295"></canvas>
            <div id="an-cmp-l" class="chart-legend"></div>
          </div>
          <div class="table-scroll" style="max-height:450px;">
            <table class="ledger">
              <thead>
                <tr>
                  <th class="sticky-col">الفرع / المركز</th>
                  ${bucketMats.map(b => `<th class="${metric === 'prod' ? 'th-gold' : ''}">${esc(b.label)}</th>`).join('')}
                  ${hasMulti ? '<th>الفارق (ر.ي)</th><th>التغير %</th>' : ''}
                  <th style="background:#081F1A;">إجمالي المصروف</th>
                  <th class="th-gold">إجمالي الإنتاج</th>
                </tr>
              </thead>
              <tbody>
                ${allCompRows.map(r => {
                  const prevV = prevB ? getVal(prevB, r) : 0;
                  const lastV = lastB ? getVal(lastB, r) : 0;
                  const diff = lastV - prevV;
                  const pct = prevV > 0 ? ((diff / prevV) * 100).toFixed(1) : (lastV > 0 ? '+100' : '0.0');
                  const isGood = metric === 'exp' ? diff <= 0 : diff >= 0;
                  return `
                    <tr>
                      <td class="sticky-col"><strong>${esc(r.center.name)}</strong></td>
                      ${bucketMats.map(b => {
                        const cellExp = r.byB[b.key]?.exp || 0;
                        const cellProd = r.byB[b.key]?.prod || 0;
                        if (metric === 'prod') return `<td class="num text-gold" style="font-weight:700;">${cellProd > 0 ? fmt(cellProd) : '—'}</td>`;
                        if (metric === 'exp') return `<td class="num">${cellExp > 0 ? fmt(cellExp) : '—'}</td>`;
                        return `<td class="num" style="line-height:1.35;">${cellProd > 0 ? `<div class="text-gold" style="font-weight:800;">${fmt(cellProd)}</div>` : '<div class="text-muted">—</div>'}${cellExp > 0 ? `<div style="font-size:10.5px;color:var(--ink-2);">صرف: ${fmt(cellExp)}</div>` : ''}</td>`;
                      }).join('')}
                      ${hasMulti ? `<td class="num ${isGood ? 'text-success' : 'text-danger'}" style="font-weight:700;">${fmt(diff)}</td><td class="num"><span class="badge ${isGood ? 'b-success' : 'b-warning'}">${pct}%</span></td>` : ''}
                      <td class="num" style="font-weight:800;background:var(--surface-2);">${fmt(r.totalExp)}</td>
                      <td class="num text-gold" style="font-weight:800;">${fmt(r.totalProd)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td class="sticky-col"><strong>الإجمالي العام</strong></td>
                  ${bucketMats.map(b => {
                    const totE = b.mat.totals.mainTotal;
                    const totP = b.mat.totals.prodTotal;
                    if (metric === 'prod') return `<td class="num" style="color:#F3CE82;font-weight:800;">${fmt(totP)}</td>`;
                    if (metric === 'exp') return `<td class="num" style="font-weight:800;">${fmt(totE)}</td>`;
                    return `<td class="num" style="line-height:1.35;"><div style="color:#F3CE82;font-weight:800;">${fmt(totP)}</div>${totE > 0 ? `<div style="font-size:10.5px;opacity:0.85;">صرف: ${fmt(totE)}</div>` : ''}</td>`;
                  }).join('')}
                  ${hasMulti ? '<td colspan="2">—</td>' : ''}
                  <td class="num" style="font-weight:800;">${fmt(allCompRows.reduce((s, r) => s + r.totalExp, 0))}</td>
                  <td class="num" style="color:#F3CE82;font-weight:800;">${fmt(allCompRows.reduce((s, r) => s + r.totalProd, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
      document.getElementById('cm-metric').onchange = e => { ui.cmpMetric = e.target.value; renderApp(); };
      document.getElementById('cm-gran').onchange = e => { ui.cmpGran = e.target.value; renderApp(); };
      document.getElementById('cm-type').onchange = e => { ui.cmpChartType = e.target.value; renderApp(); };
      document.getElementById('cm-pick').onclick = () => {
        openSheet('اختيار مراكز محددة للمقارنة', `
          <div class="flex-between" style="margin-bottom:10px;">
            <button type="button" id="pk-clear" class="btn btn-xs">الكل (إلغاء التحديد)</button>
            <button type="button" id="pk-apply" class="btn btn-sm btn-primary">تطبيق المقارنة</button>
          </div>
          <div class="grid-2">${db.centers.map(c => `<label style="display:flex;align-items:center;gap:7px;padding:5px 0;"><input type="checkbox" class="pk-c" value="${c.id}" ${ui.cmpCenters.includes(c.id) ? 'checked' : ''}/><span>${esc(c.name)}</span></label>`).join('')}</div>
        `);
        document.getElementById('pk-clear').onclick = () => document.querySelectorAll('.pk-c').forEach(x => x.checked = false);
        document.getElementById('pk-apply').onclick = () => { ui.cmpCenters = [...document.querySelectorAll('.pk-c:checked')].map(x => Number(x.value)); closeSheet(); renderApp(); };
      };

      const palette = ['#C48B2E', '#0E322A', '#1D7A5F', '#2B5B84', '#7C3AED', '#B45309', '#0F766E'];
      const chartDatasets = hasMulti
        ? bucketMats.map((bm, i) => ({
            label: `${bm.label} (${metric === 'exp' ? 'مصروف' : 'إنتاج'})`,
            data: top.map(r => getVal(bm, r)),
            color: palette[i % palette.length]
          }))
        : [
            { label: 'المصروفات', data: top.map(r => r.totalExp), color: '#0E322A' },
            { label: 'الإنتاج الشهري', data: top.map(r => r.totalProd), color: '#C48B2E' }
          ];

      window.RMCharts.render(document.getElementById('an-cmp-c'), {
        type: ui.cmpChartType, style: 'executive', labels: top.map(r => r.center.name),
        datasets: chartDatasets,
        legendEl: document.getElementById('an-cmp-l')
      });
    } else if (ui.analyticsSub === 'charts') {
      stage.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">استوديو الرسوم البيانية (7 أشكال × 4 أنماط)</h2>
            <button type="button" id="ch-save-png" class="btn btn-sm btn-gold">حفظ كصورة PNG</button>
          </div>
          <div class="card-body">
            <div class="grid-3" style="margin-bottom:10px;">
              <select id="ch-ds" class="select">
                <option value="exp_vs_prod" ${ui.chartDataset === 'exp_vs_prod' ? 'selected' : ''}>المصروفات مقابل الإنتاج</option>
                <option value="top_prod" ${ui.chartDataset === 'top_prod' ? 'selected' : ''}>أعلى 12 مركزاً إنتاجاً</option>
                <option value="top_centers" ${ui.chartDataset === 'top_centers' ? 'selected' : ''}>أعلى 12 مركزاً إنفاقاً</option>
                <option value="stacked" ${ui.chartDataset === 'stacked' ? 'selected' : ''}>مكونات العهد للمراكز</option>
                <option value="categories" ${ui.chartDataset === 'categories' ? 'selected' : ''}>توزيع بنود الصرف</option>
              </select>
              <select id="ch-tp" class="select">
                <option value="bar" ${ui.chartType === 'bar' ? 'selected' : ''}>أعمدة رأسية</option>
                <option value="horizontalBar" ${ui.chartType === 'horizontalBar' ? 'selected' : ''}>أعمدة أفقية</option>
                <option value="stackedBar" ${ui.chartType === 'stackedBar' ? 'selected' : ''}>أعمدة مكدسة</option>
                <option value="line" ${ui.chartType === 'line' ? 'selected' : ''}>خطي</option>
                <option value="area" ${ui.chartType === 'area' ? 'selected' : ''}>مساحي</option>
                <option value="doughnut" ${ui.chartType === 'doughnut' ? 'selected' : ''}>دائري / حلقي</option>
                <option value="radar" ${ui.chartType === 'radar' ? 'selected' : ''}>راداري</option>
              </select>
              <select id="ch-st" class="select">
                ${Object.entries(window.RMCharts.PALETTES).map(([k, p]) => `<option value="${k}" ${ui.chartStyle === k ? 'selected' : ''}>نمط: ${p.name}</option>`).join('')}
              </select>
            </div>
            <canvas id="st-canvas" class="chart-canvas" data-h="330"></canvas>
            <div id="st-legend" class="chart-legend"></div>
          </div>
        </div>
      `;
      document.getElementById('ch-ds').onchange = e => { ui.chartDataset = e.target.value; renderApp(); };
      document.getElementById('ch-tp').onchange = e => { ui.chartType = e.target.value; renderApp(); };
      document.getElementById('ch-st').onchange = e => { ui.chartStyle = e.target.value; renderApp(); };
      const topAll = [...matrix.rows].filter(r => r.center.section !== 'admin_extra' && (r.programTotal > 0 || r.productionTotal > 0));
      const topByExp = [...topAll].sort((a, b) => b.programTotal - a.programTotal || b.productionTotal - a.productionTotal);
      const topByProd = [...topAll].filter(r => r.productionTotal > 0).sort((a, b) => b.productionTotal - a.productionTotal);
      let labels = [], datasets = [];
      if (ui.chartDataset === 'top_prod') { const s = topByProd.slice(0, 12); labels = s.map(r => r.center.name); datasets = [{ label: 'الإنتاج الشهري', data: s.map(r => r.productionTotal), color: '#C48B2E' }]; }
      else if (ui.chartDataset === 'top_centers') { const s = topByExp.slice(0, 12); labels = s.map(r => r.center.name); datasets = [{ label: 'المصروفات', data: s.map(r => r.programTotal) }]; }
      else if (ui.chartDataset === 'exp_vs_prod') { const s = (matrix.totals.mainTotal > 0 ? topByExp : topByProd).slice(0, 10); labels = s.map(r => r.center.name); datasets = [{ label: 'المصروفات', data: s.map(r => r.programTotal), color: '#0E322A' }, { label: 'الإنتاج الشهري', data: s.map(r => r.productionTotal), color: '#C48B2E' }]; }
      else if (ui.chartDataset === 'stacked') { const s = topByExp.slice(0, 10); labels = s.map(r => r.center.name); datasets = db.categories.filter(c => c.group === 'program' && (matrix.totals.byCat[c.key] || 0) > 0).map(c => ({ label: c.name, data: s.map(r => r.vals[c.key] || 0) })); }
      else { const cs = summary.progCats.filter(c => c.amount > 0); labels = cs.map(c => c.name); datasets = [{ label: 'البند', data: cs.map(c => c.amount) }]; }
      const cv = document.getElementById('st-canvas');
      window.RMCharts.render(cv, { type: ui.chartType, style: ui.chartStyle, labels, datasets, legendEl: document.getElementById('st-legend') });
      document.getElementById('ch-save-png').onclick = () => {
        const b64 = cv.toDataURL('image/png').split(',')[1];
        downloadOrBridge(`chart_${ui.chartDataset}_${today()}.png`, 'image/png', b64, true);
      };
    } else {
      const center = db.centers.find(c => c.id === ui.centerViewId) || db.centers[0];
      const txs = db.transactions.filter(t => t.centerId === center.id);
      const prods = db.productions.filter(p => p.centerId === center.id);
      const progKeys = new Set(db.categories.filter(c => c.group === 'program').map(c => c.key));
      const exp = txs.filter(t => progKeys.has(t.catKey)).reduce((s, t) => s + t.amount, 0);
      const prod = prods.reduce((s, p) => s + p.amount, 0);
      const periodById = Object.fromEntries(db.periods.map(p => [p.id, p]));
      const sortedProds = [...prods].sort((a, b) => {
        const pa = periodById[a.periodId], pb = periodById[b.periodId];
        return ((pb?.year || 0) - (pa?.year || 0)) || ((pb?.month || 0) - (pa?.month || 0));
      });

      stage.innerHTML = `
        <div class="card">
          <div class="card-head">
            <select id="cv-sel" class="select" style="max-width:260px;font-weight:800;">
              ${db.centers.map(c => `<option value="${c.id}" ${c.id === center.id ? 'selected' : ''}>${esc(c.code)} — ${esc(c.name)}</option>`).join('')}
            </select>
            <div class="flex-gap">
              <button type="button" id="cv-add-tx" class="btn btn-xs btn-primary">+ دفعة صرف</button>
              <button type="button" id="cv-add-pr" class="btn btn-xs btn-gold">+ إنتاج شهري</button>
            </div>
          </div>
          <div class="card-body">
            <div class="grid-3" style="margin-bottom:14px;">
              <div class="insight-card"><div class="text-muted" style="font-size:11.5px;">إجمالي المصروفات</div><strong class="num" style="font-size:18px;">${fmt(exp)} ر.ي</strong></div>
              <div class="insight-card success"><div class="text-muted" style="font-size:11.5px;">إجمالي الإنتاج (${sortedProds.length} أشهر)</div><strong class="num text-gold" style="font-size:18px;">${fmt(prod)} ر.ي</strong></div>
              <div class="insight-card"><div class="text-muted" style="font-size:11.5px;">عدد الدفعات الموثقة</div><strong class="num" style="font-size:18px;">${txs.length}</strong></div>
            </div>

            <div style="margin-bottom:16px;">
              <h3 style="margin:0 0 8px;font-size:13.5px;color:var(--gold);">سجل الإنتاج الشهري للمركز (يونيو – ديسمبر 2026)</h3>
              ${sortedProds.map(pr => {
                const pObj = periodById[pr.periodId];
                const mExp = txs.filter(t => t.periodId === pr.periodId && progKeys.has(t.catKey)).reduce((s, t) => s + t.amount, 0);
                const mRatio = pr.amount > 0 && mExp > 0 ? ((mExp / pr.amount) * 100).toFixed(1) + '%' : '—';
                return `
                  <div class="flex-between" style="padding:9px 10px;margin-bottom:6px;background:var(--gold-soft);border:1px solid var(--border);border-radius:10px;font-size:12.5px;">
                    <div>
                      <span class="badge b-gold">${esc(pObj?.label || 'فترة')}</span>
                      <span class="text-muted num" style="font-size:11px;margin-right:6px;">إلى ${esc(pr.date)}</span>
                      <div style="margin-top:4px;font-size:12px;">${esc(pr.desc)}</div>
                    </div>
                    <div style="text-align:left;white-space:nowrap;">
                      <strong class="num text-gold" style="font-size:14px;">${fmt(pr.amount)} ر.ي</strong>
                      ${mExp > 0 ? `<div class="text-muted num" style="font-size:10.5px;">المصروف: ${fmt(mExp)} (${mRatio})</div>` : '<div class="text-muted" style="font-size:10.5px;">إنتاج موثّق</div>'}
                    </div>
                  </div>
                `;
              }).join('') || '<p class="text-muted">لا يوجد إنتاج مسجل لهذا المركز.</p>'}
            </div>

            <h3 style="margin:0 0 8px;font-size:13.5px;color:var(--emerald-900);">سجل دفعات الصرف والعهد</h3>
            ${txs.map(t => `
              <div class="flex-between" style="padding:9px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
                <div><span class="badge b-info">${esc(db.categories.find(c => c.key === t.catKey)?.name || t.catKey)}</span> <span class="badge b-neutral">${esc(periodById[t.periodId]?.label || '')}</span> <div style="margin-top:3px;">${esc(t.desc)}</div></div>
                <div style="text-align:left;"><strong class="num">${fmt(t.amount)}</strong><div class="text-muted num" style="font-size:10.5px;">${t.date} • ${t.time}</div></div>
              </div>
            `).join('') || '<p class="text-muted">لا توجد حركات صرف مسجلة لهذا المركز.</p>'}
          </div>
        </div>
      `;
      document.getElementById('cv-sel').onchange = e => { ui.centerViewId = Number(e.target.value); renderApp(); };
      document.getElementById('cv-add-tx').onclick = () => openCellSheet(center.id, 'work_custody');
      document.getElementById('cv-add-pr').onclick = () => openProdSheet(center.id);
    }
  }

  // ==================== VIEW 5: MORE HUB (MOBILE TOOLS & ADMIN) ====================
  function renderMoreHub(root, matrix) {
    const smsPending = (db.smsQueue || []).length;
    root.innerHTML = `
      <div class="hub-grid">
        <button type="button" class="hub-tile" data-go="sms" style="border-color:var(--gold);background:var(--gold-soft);">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg></span>
          <div><div class="hub-tile-title">تفريغ رسائل SMS الذكي (المدير المالي) ${smsPending > 0 ? `<span class="qa-badge num">${smsPending}</span>` : ''}</div><div class="hub-tile-sub">قراءة تلقائية لرسائل التحويل وتفريغها بالمركز والعهدة والوقت</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="settings" style="border-color:var(--emerald-900);background:var(--emerald-soft);">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
          <div><div class="hub-tile-title">إعدادات التطبيق وإدارة البيانات</div><div class="hub-tile-sub">إضافة شهر/سنة، مسح البيانات بأمان، هوية المؤسسة، والمظهر</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="sync" style="border-color:var(--gold);background:var(--gold-soft);">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>
          <div><div class="hub-tile-title">تصدير وإرسال واستيراد قاعدة البيانات</div><div class="hub-tile-sub">حفظ وإرسال البيانات لأي جهاز أندرويد أو آيفون بدون إنترنت</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="reports">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span>
          <div><div class="hub-tile-title">التقارير الدورية والطباعة PDF</div><div class="hub-tile-sub">تقارير شهرية، ربع سنوية، نصف سنوية، وسنوية</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="importer">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></span>
          <div><div class="hub-tile-title">استيراد Excel / Word / PDF</div><div class="hub-tile-sub">قراءة الملفات وتفكيك المعادلات تلقائياً</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="structure">
          <span class="qa-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg></span>
          <div><div class="hub-tile-title">المراكز والفترات والبنود</div><div class="hub-tile-sub">إضافة/حذف مركز، شهر/سنة، أو بند صرف</div></div>
        </button>
        <button type="button" class="hub-tile" data-go="users">
          <span class="qa-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg></span>
          <div><div class="hub-tile-title">المستخدمون وسجل التدقيق</div><div class="hub-tile-sub">إدارة الصلاحيات ومراقبة سجل الأمان</div></div>
        </button>
      </div>
    `;
    root.querySelectorAll('[data-go]').forEach(b => b.onclick = () => switchTab(b.dataset.go));
  }

  // ==================== VIEW 5B: DATABASE EXPORT / SEND / IMPORT CENTER ====================
  function renderSync(root) {
    const dbBytes = new TextEncoder().encode(JSON.stringify(db)).length;
    const dbKb = Math.max(1, Math.round(dbBytes / 1024));
    const totalProd = (db.productions || []).reduce((s, p) => s + Number(p.amount || 0), 0);
    const hasAndroidApkShare = !!(window.AndroidBridge && typeof window.AndroidBridge.shareSelfApk === 'function');
    const prev = ui.syncPreview;

    root.innerHTML = `
      <!-- DB HEALTH OVERVIEW -->
      <section class="card">
        <div class="card-head">
          <h2 class="card-title">حالة قاعدة البيانات المحلية (تعمل بدون إنترنت 100%)</h2>
          <span class="badge b-success num">${dbKb} KB • v3.3</span>
        </div>
        <div class="card-body">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;">
            <div class="insight-card"><div class="text-muted" style="font-size:11px;">الأشهر / الفترات</div><strong class="num" style="font-size:18px;">${db.periods.length}</strong></div>
            <div class="insight-card"><div class="text-muted" style="font-size:11px;">المراكز والفروع</div><strong class="num" style="font-size:18px;">${db.centers.length}</strong></div>
            <div class="insight-card"><div class="text-muted" style="font-size:11px;">حركات الصرف</div><strong class="num" style="font-size:18px;">${fmt(db.transactions.length)}</strong></div>
            <div class="insight-card success"><div class="text-muted" style="font-size:11px;">سجلات الإنتاج</div><strong class="num text-gold" style="font-size:18px;">${db.productions.length}</strong><div class="text-muted" style="font-size:10.5px;margin-top:2px;"><span class="num">${fmt(totalProd)}</span> ر.ي</div></div>
          </div>
          ${ui.undoSnapshot ? `
            <div class="flex-between" style="margin-top:10px;padding:10px 12px;background:var(--gold-soft);border:1px solid var(--gold);border-radius:10px;">
              <span style="font-size:12.5px;font-weight:700;">تم حفظ نسخة أمان تلقائية قبل آخر استيراد</span>
              <button type="button" id="sy-undo" class="btn btn-xs btn-danger">تراجع واستعادة النسخة السابقة</button>
            </div>
          ` : ''}
        </div>
      </section>

      <div class="grid-2">
        <!-- EXPORT & SEND CARD -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">1) تصدير وإرسال قاعدة البيانات</h2>
            <span class="badge b-gold">لأي جهاز آخر</span>
          </div>
          <div class="card-body">
            <p class="text-muted" style="font-size:12.5px;margin-top:0;line-height:1.6;">صدّر كامل قاعدة البيانات (الصرفيات، الإنتاج، المراكز، الأشهر، المستخدمين، وسجل التدقيق) كملف واحد موثّق بتوقيع سلامة، وأرسله مباشرة لأي جهاز أندرويد أو آيفون عبر واتساب أو AirDrop أو البلوتوث.</p>
            <div class="field">
              <label>ملاحظة تعريفية للنسخة المصدّرة (اختياري)</label>
              <input id="sy-note" class="input" placeholder="مثال: تحديث ديسمبر 2026 — جهاز الإدارة العامة" />
            </div>
            <div style="display:flex;flex-direction:column;gap:9px;margin-top:10px;">
              <button type="button" id="sy-share" class="btn btn-gold" style="width:100%;padding:12px;">
                📤 تصدير وإرسال قاعدة البيانات الآن (واتساب / AirDrop / بلوتوث)
              </button>
              <button type="button" id="sy-download" class="btn btn-primary" style="width:100%;padding:11px;">
                💾 حفظ ملف قاعدة البيانات في الجهاز (.json)
              </button>
              <button type="button" id="sy-copy-code" class="btn" style="width:100%;padding:10px;">
                📋 نسخ كود النقل السريع (للإرسال كرسالة نصية)
              </button>
              ${hasAndroidApkShare ? `
                <button type="button" id="sy-share-apk" class="btn" style="width:100%;padding:10px;border-color:var(--emerald-900);color:var(--emerald-900);">
                  📱 إرسال نسخة التطبيق (APK) لجهاز أندرويد آخر بدون نت
                </button>
              ` : ''}
            </div>
          </div>
        </section>

        <!-- IMPORT & LOAD CARD -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">2) استيراد وتحميل قاعدة بيانات</h2>
            <span class="badge b-info">من جهاز آخر</span>
          </div>
          <div class="card-body">
            ${!can('write') ? '<div class="insight-card warning">صلاحيتك للعرض فقط — يتطلب الاستيراد حساب مدير أو محاسب.</div>' : `
              <p class="text-muted" style="font-size:12.5px;margin-top:0;line-height:1.6;">اختر ملف قاعدة البيانات المستلم (<code>.json</code>) من التنزيلات أو الملفات، أو الصق كود النقل السريع، لمعاينة محتوياته وتأكيد التحميل.</p>
              <label class="dropzone" style="padding:18px 12px;">
                <input id="sy-file" type="file" accept=".json,application/json,text/plain,*/*" class="hidden" />
                <div style="font-size:14px;font-weight:800;color:var(--emerald-900);">📂 اضغط لاختيار ملف قاعدة البيانات (.json)</div>
                <div class="text-muted" style="font-size:11.5px;margin-top:4px;">متوافق مع جميع نسخ الأندرويد والآيفون والكمبيوتر</div>
              </label>

              <div class="field" style="margin-top:12px;">
                <label>أو الصق كود النقل السريع (RMDB1:...)</label>
                <div class="flex-gap">
                  <input id="sy-code-in" class="input" style="flex:1;" placeholder="الصق الكود المنسوخ هنا..." />
                  <button type="button" id="sy-parse-code" class="btn btn-sm btn-primary">معاينة</button>
                </div>
              </div>

              ${prev ? `
                <div style="margin-top:12px;padding:12px;border-radius:12px;border:1.5px solid var(--gold);background:var(--gold-soft);">
                  <div class="flex-between" style="margin-bottom:6px;">
                    <strong style="font-size:13px;">معاينة قاعدة البيانات المستوردة</strong>
                    <span class="badge ${prev.meta.checksumOk ? 'b-success' : 'b-danger'}">${prev.meta.checksumOk ? '✓ ملف سليم وموثّق' : '⚠ تحقق من الملف'}</span>
                  </div>
                  <div style="font-size:12px;line-height:1.7;">
                    <div><strong>المُرسل:</strong> ${esc(prev.meta.exportedBy)} • <span class="num">${esc(prev.meta.exportedAt)}</span></div>
                    ${prev.meta.note ? `<div><strong>ملاحظة:</strong> ${esc(prev.meta.note)}</div>` : ''}
                    <div><strong>المحتوى:</strong> <span class="num">${prev.stats.periods}</span> أشهر • <span class="num">${prev.stats.centers}</span> مركزاً • <span class="num">${fmt(prev.stats.transactions)}</span> حركة صرف • <span class="num">${prev.stats.productions}</span> سجل إنتاج</div>
                    <div><strong>إجمالي المصروفات:</strong> <span class="num">${fmt(prev.stats.totalExp)} ر.ي</span> | <strong>الإنتاج:</strong> <span class="num text-gold">${fmt(prev.stats.totalProd)} ر.ي</span></div>
                  </div>
                  <div class="flex-gap" style="margin-top:10px;">
                    <button type="button" id="sy-apply-replace" class="btn btn-sm btn-primary" style="flex:1;">استبدال كامل (تطابق 100%)</button>
                    <button type="button" id="sy-apply-merge" class="btn btn-sm btn-gold" style="flex:1;">دمج ذكي (إضافة الجديد)</button>
                    <button type="button" id="sy-cancel-prev" class="btn btn-sm">إلغاء</button>
                  </div>
                </div>
              ` : ''}
            `}
          </div>
        </section>
      </div>

      <!-- TRANSFER GUIDE -->
      <section class="card">
        <div class="card-head"><h3 class="card-title">دليل نقل التطبيق والبيانات بين الأندرويد والآيفون بدون نت</h3></div>
        <div class="card-body" style="font-size:12.5px;line-height:1.85;color:var(--ink-2);">
          <div><strong>1) نقل البيانات لأي جهاز آخر:</strong> اضغط <em>«تصدير وإرسال قاعدة البيانات الآن»</em> ← أرسل الملف عبر واتساب أو AirDrop أو البلوتوث ← في الجهاز الآخر افتح التطبيق ← <em>«تصدير واستيراد البيانات»</em> ← اختر الملف واضغط <em>«استبدال كامل»</em> أو <em>«دمج ذكي»</em>.</div>
          <div><strong>2) نسخ التطبيق لأجهزة الأندرويد:</strong> انسخ ملف <code>حسابات_مراكز_الصيانة.apk</code> أو اضغط زر <em>«إرسال نسخة التطبيق (APK)»</em> من داخل تطبيق الأندرويد مباشرة للتثبيت على أي هاتف أندرويد بدون إنترنت.</div>
          <div><strong>3) نسخ التطبيق لأجهزة الآيفون (بدون نت):</strong> انسخ ملف <code>حسابات_مراكز_الصيانة_آيفون_بدون_نت.html</code> عبر AirDrop أو واتساب أو تطبيق «الملفات (Files)» وافتحه مباشرة في الآيفون بدون أي حاجة للإنترنت.</div>
        </div>
      </section>
    `;

    const makeFilename = () => `حسابات_مراكز_الصيانة_${today()}.json`;
    const getNote = () => document.getElementById('sy-note')?.value || '';

    document.getElementById('sy-share').onclick = async () => {
      const env = buildDbExportEnvelope(getNote());
      const json = JSON.stringify(env, null, 2);
      logAudit(`تصدير وإرسال قاعدة البيانات (${env.stats.periods} أشهر، ${env.stats.transactions} حركة)`);
      saveDb();
      await shareFileOrDownload(makeFilename(), 'application/json', json, 'قاعدة بيانات حسابات مراكز الصيانة');
    };

    document.getElementById('sy-download').onclick = () => {
      const env = buildDbExportEnvelope(getNote());
      const json = JSON.stringify(env, null, 2);
      logAudit(`حفظ نسخة قاعدة البيانات محلياً (${env.stats.periods} أشهر)`);
      saveDb();
      downloadOrBridge(makeFilename(), 'application/json', json, false);
    };

    document.getElementById('sy-copy-code').onclick = () => {
      const env = buildDbExportEnvelope(getNote());
      const code = 'RMDB1:' + utf8ToB64(JSON.stringify(env));
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(() => toast('تم نسخ كود النقل السريع — الصقه في أي جهاز آخر')).catch(() => shareOrCopy('كود نقل قاعدة البيانات', code));
      } else {
        shareOrCopy('كود نقل قاعدة البيانات', code);
      }
    };

    const apkBtn = document.getElementById('sy-share-apk');
    if (apkBtn) apkBtn.onclick = () => {
      try { window.AndroidBridge.shareSelfApk(); } catch (e) { toast('تعذرت مشاركة التطبيق: ' + e.message, 'error'); }
    };

    const undoBtn = document.getElementById('sy-undo');
    if (undoBtn) undoBtn.onclick = () => {
      if (!ui.undoSnapshot) return;
      db = JSON.parse(ui.undoSnapshot);
      ui.undoSnapshot = null;
      saveDb();
      toast('تم التراجع واستعادة النسخة السابقة بنجاح');
      renderApp();
    };

    const fileIn = document.getElementById('sy-file');
    if (fileIn) fileIn.onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        ui.syncPreview = parseDbImportText(await f.text());
        toast('تمت قراءة ملف قاعدة البيانات — راجع الملخص ثم اختر طريقة التحميل');
        renderApp();
      } catch (err) { toast(err.message, 'error'); }
    };

    const parseBtn = document.getElementById('sy-parse-code');
    if (parseBtn) parseBtn.onclick = () => {
      try {
        ui.syncPreview = parseDbImportText(document.getElementById('sy-code-in').value);
        toast('تم التحقق من كود النقل بنجاح');
        renderApp();
      } catch (err) { toast(err.message, 'error'); }
    };

    const repBtn = document.getElementById('sy-apply-replace');
    if (repBtn && prev) repBtn.onclick = () => {
      applyImportedDbReplace(prev);
      ui.syncPreview = null;
      toast('تم تحميل قاعدة البيانات الجديدة بالكامل بنجاح ✓');
      renderApp();
    };

    const mrgBtn = document.getElementById('sy-apply-merge');
    if (mrgBtn && prev) mrgBtn.onclick = () => {
      const res = applyImportedDbMerge(prev);
      ui.syncPreview = null;
      toast(`تم الدمج الذكي: +${res.addedPeriods} فترة، +${res.addedTx} صرف، ${res.updatedProd} إنتاج`);
      renderApp();
    };

    const cnlBtn = document.getElementById('sy-cancel-prev');
    if (cnlBtn) cnlBtn.onclick = () => { ui.syncPreview = null; renderApp(); };
  }

  // ==================== VIEW 6: PERIODIC REPORTS ====================
  function renderReports(root) {
    const yearPeriods = db.periods.filter(p => p.year === ui.repYear).sort((a, b) => b.month - a.month);
    if (ui.repGran === 'monthly' && !yearPeriods.some(p => p.month === ui.repBucket)) {
      ui.repBucket = yearPeriods[0]?.month || 12;
    } else if (ui.repGran === 'quarterly' && (ui.repBucket < 1 || ui.repBucket > 4)) {
      ui.repBucket = 4;
    } else if (ui.repGran === 'semiannual' && (ui.repBucket < 1 || ui.repBucket > 2)) {
      ui.repBucket = 2;
    }
    const periods = getPeriodsBy(ui.repGran, ui.repYear, ui.repBucket, ui.repGran === 'monthly' ? yearPeriods.find(p => p.month === ui.repBucket)?.id : null);
    const matrix = computeMatrix(periods);
    const summary = computeSmartSummary(matrix);
    const prog = db.categories.filter(c => c.group === 'program');
    const years = [...new Set(db.periods.map(p => p.year))].sort((a, b) => b - a);
    const bktOptions = ui.repGran === 'monthly'
      ? yearPeriods.map(p => `<option value="${p.month}" ${p.month === ui.repBucket ? 'selected' : ''}>${esc(p.label)}</option>`).join('')
      : ui.repGran === 'quarterly'
        ? [4, 3, 2, 1].map(q => `<option value="${q}" ${q === ui.repBucket ? 'selected' : ''}>الربع ${q}</option>`).join('')
        : ui.repGran === 'semiannual'
          ? [2, 1].map(h => `<option value="${h}" ${h === ui.repBucket ? 'selected' : ''}>النصف ${h === 1 ? 'الأول' : 'الثاني'}</option>`).join('')
          : `<option value="1">السنة كاملة (${yearPeriods.length} أشهر)</option>`;

    root.innerHTML = `
      <div class="card no-print">
        <div class="card-head">
          <h2 class="card-title">إعداد التقارير الدورية الرسمية</h2>
          <div class="flex-gap">
            <button type="button" id="rp-print" class="btn btn-sm btn-primary">طباعة / حفظ PDF</button>
            <button type="button" id="rp-csv" class="btn btn-sm btn-gold">تصدير Excel</button>
          </div>
        </div>
        <div class="card-body grid-2">
          <select id="rp-gran" class="select">
            <option value="monthly" ${ui.repGran === 'monthly' ? 'selected' : ''}>تقرير شهري</option>
            <option value="quarterly" ${ui.repGran === 'quarterly' ? 'selected' : ''}>تقرير ربع سنوي</option>
            <option value="semiannual" ${ui.repGran === 'semiannual' ? 'selected' : ''}>تقرير نصف سنوي</option>
            <option value="annual" ${ui.repGran === 'annual' ? 'selected' : ''}>تقرير سنوي</option>
          </select>
          <select id="rp-bkt" class="select" ${ui.repGran === 'annual' ? 'disabled' : ''}>${bktOptions}</select>
          <select id="rp-yr" class="select">${years.map(y => `<option value="${y}" ${y === ui.repYear ? 'selected' : ''}>سنة ${y}</option>`).join('')}</select>
          <select id="rp-tpl" class="select">
            <option value="full_sheet" ${ui.repTemplate === 'full_sheet' ? 'selected' : ''}>كشف العهد والمصروفات الشامل</option>
            <option value="prod_eff" ${ui.repTemplate === 'prod_eff' ? 'selected' : ''}>مقارنة الإنتاج بالمصروفات</option>
            <option value="executive" ${ui.repTemplate === 'executive' ? 'selected' : ''}>التقرير التنفيذي لمتخذي القرار</option>
          </select>
        </div>
      </div>

      <div class="card">
        <div class="card-body">
          <div class="flex-between" style="border-bottom:2px solid var(--emerald-900);padding-bottom:10px;margin-bottom:14px;">
            <div>
              <h2 style="margin:0;font-size:16.5px;">كشف وتقرير حسابات مراكز الصيانة</h2>
              <div class="text-muted" style="font-size:12px;">الفترة: ${esc(summary.periodLabel)} • تاريخ الإصدار: ${today()}</div>
            </div>
            <div style="text-align:left;font-size:12px;">
              <div>المُصدر: <strong>${esc(ui.user.name)}</strong></div>
              <div>الإجمالي المعتمد: <strong class="num">${fmt(matrix.totals.mainTotal)} ر.ي</strong></div>
              <div>إجمالي الإنتاج: <strong class="num text-gold">${fmt(matrix.totals.prodTotal)} ر.ي</strong></div>
            </div>
          </div>

          ${ui.repTemplate === 'executive' ? `
            <pre style="white-space:pre-wrap;font-family:inherit;line-height:1.9;background:var(--surface-2);padding:14px;border-radius:12px;border:1px solid var(--border);">${esc(summary.narrative)}</pre>
          ` : `
            <div class="table-scroll" style="max-height:none;">
              <table class="ledger">
                <thead>
                  <tr><th>م</th><th>المركز</th>${ui.repTemplate === 'full_sheet' ? prog.map(c => `<th>${esc(c.name)}</th>`).join('') : ''}<th>إجمالي المصروف</th><th class="th-gold">الإنتاج الشهري</th><th>الصافي</th></tr>
                </thead>
                <tbody>
                  ${matrix.rows.map((r, i) => `
                    <tr>
                      <td class="num">${esc(r.center.code || i + 1)}</td>
                      <td><strong>${esc(r.center.name)}</strong></td>
                      ${ui.repTemplate === 'full_sheet' ? prog.map(c => `<td class="num">${fmt(r.vals[c.key] || 0)}</td>`).join('') : ''}
                      <td class="num" style="font-weight:800;">${fmt(r.programTotal)}</td>
                      <td class="num text-gold" style="font-weight:700;">${fmt(r.productionTotal)}</td>
                      <td class="num">${fmt(r.netBalance)}</td>
                    </tr>
                  `).join('')}
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="${ui.repTemplate === 'full_sheet' ? 2 + prog.length : 2}"><strong>الإجمالي العام</strong></td>
                    <td class="num" style="font-weight:800;">${fmt(matrix.totals.progTotal)}</td>
                    <td class="num" style="color:#F3CE82;font-weight:800;">${fmt(matrix.totals.prodTotal)}</td>
                    <td class="num" style="font-weight:800;">${fmt(matrix.totals.netBalance)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          `}
        </div>
      </div>
    `;
    document.getElementById('rp-gran').onchange = e => { ui.repGran = e.target.value; renderApp(); };
    document.getElementById('rp-bkt').onchange = e => { ui.repBucket = Number(e.target.value); renderApp(); };
    document.getElementById('rp-yr').onchange = e => { ui.repYear = Number(e.target.value); renderApp(); };
    document.getElementById('rp-tpl').onchange = e => { ui.repTemplate = e.target.value; renderApp(); };
    document.getElementById('rp-print').onclick = () => printOrBridge(`تقرير ${summary.periodLabel}`);
    document.getElementById('rp-csv').onclick = () => exportCsv(matrix);
  }

  // ==================== VIEW 7: SMART IMPORTER ====================
  function renderImporter(root) {
    const p = ui.importPreview;
    root.innerHTML = `
      <div class="card">
        <div class="card-head"><h2 class="card-title">المستورد الذكي للملفات (Excel / Word / PDF / CSV)</h2></div>
        <div class="card-body">
          ${!can('import') ? '<div class="insight-card warning">صلاحيتك لا تسمح باستيراد الملفات.</div>' : `
            <label class="dropzone">
              <input id="imp-in" type="file" accept=".xlsx,.docx,.pdf,.csv,.tsv,.txt" class="hidden" />
              <div style="font-size:30px;margin-bottom:6px;">📂</div>
              <div style="font-weight:800;font-size:14.5px;margin-bottom:4px;">اضغط لاختيار ملف من الهاتف (Excel / Word / PDF / CSV)</div>
              <div class="text-muted" style="font-size:12px;">يقرأ الأعمدة العربية ويفكّك معادلات الجمع تلقائياً إلى دفعات مستقلة بدقة عالية</div>
            </label>
          `}
        </div>
      </div>

      ${p ? `
        <div class="card">
          <div class="card-head">
            <div><strong style="font-size:14px;">معاينة: ${esc(p.filename)}</strong><div class="text-muted" style="font-size:11.5px;">تم استخراج ${p.records.length} مركزاً</div></div>
            <div class="flex-gap">
              <select id="imp-pid" class="select" style="width:auto;padding:6px 10px;">${db.periods.map(x => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select>
              <button type="button" id="imp-go" class="btn btn-sm btn-primary">اعتماد وتفريغ البيانات</button>
              <button type="button" id="imp-cancel" class="btn btn-sm">إلغاء</button>
            </div>
          </div>
          <div class="table-scroll" style="max-height:360px;">
            <table class="ledger">
              <thead><tr><th>المركز</th><th>الحالة</th><th>الدفعات</th><th>إجمالي المصروف</th><th>الإنتاج</th></tr></thead>
              <tbody>
                ${p.records.map(r => `<tr><td><strong>${esc(r.centerName)}</strong></td><td>${r.centerId ? '<span class="badge b-success">مطابق</span>' : '<span class="badge b-warning">مركز جديد</span>'}</td><td class="num">${r.entries}</td><td class="num" style="font-weight:800;">${fmt(r.total)}</td><td class="num">${fmt(r.prod)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;

    const inp = document.getElementById('imp-in');
    if (inp) inp.onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      toast('جارٍ قراءة وتحليل الملف...');
      try {
        ui.importPreview = await window.RMImporter.parseFile(f, db.categories, db.centers);
        toast(`تم استخراج ${ui.importPreview.records.length} مركزاً بنجاح`);
        renderApp();
      } catch (err) { toast('خطأ في قراءة الملف: ' + err.message, 'error'); }
    };
    const go = document.getElementById('imp-go');
    if (go && p) go.onclick = () => {
      const pid = Number(document.getElementById('imp-pid').value);
      let cnt = 0;
      for (const r of p.records) {
        let cid = r.centerId;
        if (!cid) { cid = db.nextId++; db.centers.push({ id: cid, code: String(db.centers.length + 1), name: r.centerName, section: 'main', policy: 'central', desc: '' }); }
        for (const [k, item] of Object.entries(r.values)) {
          item.parts.forEach((amt, idx) => {
            db.transactions.unshift({ id: db.nextId++, periodId: pid, centerId: cid, catKey: k, amount: amt, date: today(), time: nowTime(), ref: 'IMP', desc: `مستورد من ${p.filename} (${idx + 1})`, user: ui.user.name });
            cnt++;
          });
        }
        if (r.prod > 0) upsertProduction(db, { periodId: pid, centerId: cid, amount: r.prod, qty: 0, unit: 'ر.ي', date: today(), time: nowTime(), desc: `إنتاج إلى تاريخ ${today()} — مستورد من ${p.filename}`, user: ui.user.name, silent: true });
      }
      logAudit(`استيراد ملف ${p.filename} (${cnt} حركة)`);
      ui.importPreview = null; saveDb(); toast(`تم تفريغ ${cnt} حركة في النظام بنجاح`); renderApp();
    };
    const cancel = document.getElementById('imp-cancel');
    if (cancel) cancel.onclick = () => { ui.importPreview = null; renderApp(); };
  }

  // ==================== VIEW 8: STRUCTURE (CENTERS, PERIODS, CATEGORIES) ====================
  function renderStructure(root) {
    const ed = can('structure');
    const maxY = db.periods.length ? Math.max(...db.periods.map(p => p.year)) : 2026;
    root.innerHTML = `
      <div class="grid-3">
        <div class="card">
          <div class="card-head"><h3 class="card-title">الفترات والسنوات (${db.periods.length})</h3></div>
          <div class="card-body">
            ${ed ? `
              <form id="f-np" style="margin-bottom:10px;">
                <div class="flex-gap" style="margin-bottom:7px;">
                  <input id="np-y" type="number" min="2000" max="2100" class="input num" style="width:92px;padding:7px;" value="${maxY + 1}" />
                  <select id="np-m" class="select" style="flex:1;min-width:115px;padding:7px;">${arabicMonthOptionsHtml(1)}</select>
                </div>
                <div class="flex-gap">
                  <button type="submit" class="btn btn-xs btn-primary" style="flex:1;">+ إضافة الشهر</button>
                  <button type="button" id="np-yr" class="btn btn-xs btn-gold" style="flex:1;">+ سنة كاملة (12 شهراً)</button>
                </div>
              </form>
            ` : ''}
            <div style="max-height:280px;overflow-y:auto;">
              ${db.periods.map(p => `<div class="flex-between" style="padding:7px 0;border-bottom:1px solid var(--border);"><strong>${esc(p.label)}</strong>${can('delete') && db.periods.length > 1 ? `<button type="button" class="btn btn-xs btn-danger" data-dp="${p.id}">حذف</button>` : ''}</div>`).join('')}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3 class="card-title">بنود الصرف والعهد (${db.categories.length})</h3></div>
          <div class="card-body">
            ${ed ? `
              <form id="f-nk" class="flex-gap" style="margin-bottom:10px;">
                <input id="nk-name" class="input" style="flex:1;padding:7px;" required placeholder="اسم بند صرف جديد..." />
                <button type="submit" class="btn btn-xs btn-primary">+ إضافة</button>
              </form>
            ` : ''}
            <div style="max-height:280px;overflow-y:auto;">
              ${db.categories.map(c => `<div class="flex-between" style="padding:7px 0;border-bottom:1px solid var(--border);"><div><strong>${esc(c.name)}</strong><div class="text-muted" style="font-size:10.5px;">${c.group === 'program' ? 'ضمن البرنامج' : 'مساند'} (${esc(c.unit)})</div></div>${can('delete') ? `<button type="button" class="btn btn-xs btn-danger" data-dk="${c.key}">حذف</button>` : ''}</div>`).join('')}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3 class="card-title">الفروع والمراكز (${db.centers.length})</h3></div>
          <div class="card-body">
            ${ed ? `
              <form id="f-nc" class="flex-gap" style="margin-bottom:10px;">
                <input id="nc-name" class="input" style="flex:1;padding:7px;" required placeholder="اسم مركز / فرع جديد..." />
                <button type="submit" class="btn btn-xs btn-primary">+ إضافة</button>
              </form>
            ` : ''}
            <div style="max-height:280px;overflow-y:auto;">
              ${db.centers.map(c => `<div class="flex-between" style="padding:7px 0;border-bottom:1px solid var(--border);"><span><strong>${esc(c.name)}</strong></span>${can('delete') ? `<button type="button" class="btn btn-xs btn-danger" data-dc="${c.id}">حذف</button>` : ''}</div>`).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
    const fnp = document.getElementById('f-np');
    if (fnp) fnp.onsubmit = e => {
      e.preventDefault();
      addPeriodMonth(document.getElementById('np-y').value, document.getElementById('np-m').value, false);
      renderApp();
    };
    const nyr = document.getElementById('np-yr');
    if (nyr) nyr.onclick = () => {
      addFullYear(document.getElementById('np-y').value, false);
      renderApp();
    };
    const fnk = document.getElementById('f-nk');
    if (fnk) fnk.onsubmit = e => {
      e.preventDefault();
      const name = document.getElementById('nk-name').value.trim();
      db.categories.push({ id: db.nextId++, key: 'cat_' + Date.now(), name, group: 'program', unit: 'ر.ي', desc: '' });
      logAudit(`إضافة بند صرف: ${name}`); saveDb(); toast('تمت إضافة البند'); renderApp();
    };
    const fnc = document.getElementById('f-nc');
    if (fnc) fnc.onsubmit = e => {
      e.preventDefault();
      const name = document.getElementById('nc-name').value.trim();
      db.centers.push({ id: db.nextId++, code: String(db.centers.length + 1), name, section: 'main', policy: 'central', desc: '' });
      logAudit(`إضافة مركز: ${name}`); saveDb(); toast('تمت إضافة المركز'); renderApp();
    };
    root.querySelectorAll('[data-dp]').forEach(b => b.onclick = () => {
      const pid = Number(b.dataset.dp);
      const target = db.periods.find(x => x.id === pid);
      if (!target || db.periods.length <= 1) return;
      openConfirmWipeSheet({
        title: `حذف الفترة: ${target.label}`,
        message: `سيتم حذف الفترة «${target.label}» وجميع مصروفاتها وإنتاجها المسجل. هل تريد المتابعة؟`,
        confirmLabel: 'تأكيد حذف الفترة',
        onConfirm: () => {
          db.deletedPeriodKeys = db.deletedPeriodKeys || [];
          const pk = `${target.year}-${target.month}`;
          if (!db.deletedPeriodKeys.includes(pk)) db.deletedPeriodKeys.push(pk);
          db.periods = db.periods.filter(x => x.id !== pid);
          db.transactions = db.transactions.filter(t => t.periodId !== pid);
          db.productions = db.productions.filter(p => p.periodId !== pid);
          if (ui.periodId === pid) ui.periodId = db.periods[0]?.id;
          if (ui.bulkPid === pid) ui.bulkPid = db.periods[0]?.id;
          logAudit(`حذف فترة مالية: ${target.label}`);
          toast(`تم حذف ${target.label}`);
        }
      });
    });
    root.querySelectorAll('[data-dk]').forEach(b => b.onclick = () => { db.categories = db.categories.filter(x => x.key !== b.dataset.dk); saveDb(); renderApp(); });
    root.querySelectorAll('[data-dc]').forEach(b => b.onclick = () => { db.centers = db.centers.filter(x => x.id !== Number(b.dataset.dc)); saveDb(); renderApp(); });
  }

  // ==================== VIEW 9: USERS & AUDIT LOG ====================
  function renderUsers(root) {
    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h2 class="card-title">إدارة المستخدمين والصلاحيات (${db.users.length})</h2></div>
          <div class="card-body">
            ${can('users') ? `
              <form id="f-nu" style="margin-bottom:12px;padding:10px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);">
                <div class="grid-2">
                  <div class="field"><label>اسم المستخدم</label><input id="nu-u" class="input" required placeholder="مثال: ahmed" /></div>
                  <div class="field"><label>الاسم الكامل</label><input id="nu-n" class="input" required placeholder="الاسم الكامل" /></div>
                </div>
                <div class="grid-2">
                  <div class="field"><label>كلمة المرور</label><input id="nu-p" type="password" class="input" required placeholder="••••••" /></div>
                  <div class="field"><label>الصلاحية</label><select id="nu-r" class="select"><option value="admin">مدير النظام</option><option value="accountant">محاسب رئيسي</option><option value="data_entry">مدخل بيانات</option><option value="viewer">متخذ قرار</option></select></div>
                </div>
                <button type="submit" class="btn btn-primary btn-sm" style="width:100%;">+ إضافة مستخدم</button>
              </form>
            ` : '<div class="insight-card info">إدارة المستخدمين متاحة لمدير النظام فقط.</div>'}
            ${db.users.map(u => `
              <div class="flex-between" style="padding:8px 0;border-bottom:1px solid var(--border);">
                <div><strong>${esc(u.name)}</strong> <span class="badge b-info">${ROLE_LABELS[u.role] || u.role}</span><div class="text-muted num" style="font-size:11px;">@${esc(u.username)}</div></div>
                ${can('users') && u.id !== ui.user.id ? `<button type="button" class="btn btn-xs btn-danger" data-du="${u.id}">حذف</button>` : ''}
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3 class="card-title">سجل التدقيق والأمان (${db.audit.length})</h3></div>
          <div class="card-body" style="max-height:420px;overflow-y:auto;">
            ${db.audit.map(a => `
              <div style="padding:7px 0;border-bottom:1px solid var(--border);font-size:12px;">
                <div class="flex-between"><strong>${esc(a.user)}</strong><span class="text-muted num" style="font-size:10.5px;">${esc(a.time)}</span></div>
                <div class="text-muted">${esc(a.action)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    const fnu = document.getElementById('f-nu');
    if (fnu) fnu.onsubmit = e => {
      e.preventDefault();
      const uname = document.getElementById('nu-u').value.trim();
      if (db.users.some(u => u.username === uname)) return toast('اسم المستخدم موجود مسبقاً', 'error');
      const name = document.getElementById('nu-n').value.trim(), role = document.getElementById('nu-r').value;
      db.users.push({ id: db.nextId++, username: uname, name, role, passHash: simpleHash(document.getElementById('nu-p').value), active: true });
      logAudit(`إضافة مستخدم: ${name} (${ROLE_LABELS[role]})`); saveDb(); toast('تمت إضافة المستخدم بنجاح'); renderApp();
    };
    root.querySelectorAll('[data-du]').forEach(b => b.onclick = () => {
      db.users = db.users.filter(x => x.id !== Number(b.dataset.du));
      logAudit('حذف مستخدم'); saveDb(); renderApp();
    });
  }

  // ==================== VIEW 9B: SMART SMS ACCOUNTING ENGINE (v3.4.0) ====================
  function hasNativeSms() {
    return !!(window.AndroidBridge && typeof window.AndroidBridge.readFinanceSms === 'function');
  }

  function getSmsParseCtx() {
    return {
      centers: db.centers,
      categories: db.categories,
      periods: db.periods,
      activePeriodId: ui.periodId || db.periods[0]?.id || 1,
      customRules: (db.smsSettings && db.smsSettings.customRules) || []
    };
  }

  function postSmsItemToLedger(item, autoPosted = false) {
    if (!item || !item.centerId || !item.catKey || !(Number(item.amount) > 0)) return false;
    const periodId = Number(item.periodId) || ui.periodId || db.periods[0]?.id || 1;
    const centerId = Number(item.centerId);
    const amount = Number(item.amount);
    const center = db.centers.find(c => c.id === centerId);
    const cat = db.categories.find(c => c.key === item.catKey);
    const txId = db.nextId++;
    const ref = `SMS-${String(txId).slice(-5)}`;
    const tx = {
      id: txId,
      periodId,
      centerId,
      catKey: item.catKey,
      amount,
      date: item.date || today(),
      time: item.time || nowTime(),
      desc: (item.desc || `توثيق SMS: ${item.rawBody || ''}`).trim(),
      ref,
      source: 'sms',
      smsRaw: item.rawBody || '',
      smsAddress: item.address || '',
      user: ui.user ? ui.user.name : 'النظام (SMS)'
    };
    db.transactions.unshift(tx);
    db.smsProcessedIds = db.smsProcessedIds || [];
    if (item.id && !db.smsProcessedIds.includes(item.id)) {
      db.smsProcessedIds.unshift(item.id);
      if (db.smsProcessedIds.length > 600) db.smsProcessedIds.length = 600;
    }
    db.smsHistory = db.smsHistory || [];
    db.smsHistory.unshift({
      id: item.id || ref,
      txId,
      ref,
      periodId,
      centerId,
      centerName: center ? center.name : item.centerName,
      catKey: item.catKey,
      catName: cat ? cat.name : item.catName,
      amount,
      date: tx.date,
      time: tx.time,
      rawBody: item.rawBody || '',
      desc: tx.desc,
      direction: item.direction || '',
      autoPosted: !!autoPosted,
      postedAt: nowStamp()
    });
    if (db.smsHistory.length > 200) db.smsHistory.length = 200;
    db.smsQueue = (db.smsQueue || []).filter(q => q.id !== item.id);
    logAudit(`${autoPosted ? 'ترحيل SMS تلقائي' : 'اعتماد وتفريغ SMS'}: ${fmt(amount)} ر.ي → ${center ? center.name : centerId} (${cat ? cat.name : item.catKey}) [${ref}]`);
    saveDb();
    return true;
  }

  function enqueueParsedSmsItems(parsedList, { allowAutoApprove = false } = {}) {
    db.smsQueue = db.smsQueue || [];
    db.smsProcessedIds = db.smsProcessedIds || [];
    let added = 0, autoPosted = 0, skippedDup = 0;
    for (const p of parsedList) {
      if (!p || !p.rawBody) continue;
      if (db.smsProcessedIds.includes(p.id) || db.smsQueue.some(q => q.id === p.id)) {
        skippedDup++;
        continue;
      }
      if (allowAutoApprove && db.smsSettings && db.smsSettings.autoApprove100 && p.confidence >= 100 && p.amount > 0 && p.centerId && p.catExplicit && p.warnings.length === 0) {
        if (postSmsItemToLedger(p, true)) { autoPosted++; continue; }
      }
      db.smsQueue.unshift(p);
      added++;
    }
    if (added > 0 || autoPosted > 0) saveDb();
    return { added, autoPosted, skippedDup };
  }

  function scanAndroidFinanceSms(silent = false) {
    if (!hasNativeSms()) {
      if (!silent) toast('القراءة التلقائية متاحة داخل تطبيق الأندرويد (APK) — يمكنك استخدام اللصق الذكي أدناه', 'warn');
      return { ok: false };
    }
    if (!window.AndroidBridge.hasSmsPermission()) {
      if (!silent) toast('يرجى تفعيل إذن قراءة رسائل SMS أولاً', 'warn');
      return { ok: false, reason: 'NO_PERMISSION' };
    }
    const st = db.smsSettings || {};
    const phonesCsv = st.scanAllOutgoing ? '*' : String(st.directorPhones || '').trim();
    if (!phonesCsv) {
      if (!silent) toast('أدخل رقم هاتف المدير المالي أولاً (أو فعّل فحص جميع الرسائل الصادرة)', 'warn');
      return { ok: false, reason: 'NO_NUMBERS' };
    }
    const days = Math.max(1, Math.min(Number(st.lookbackDays || 30), 365));
    const sinceMs = Date.now() - days * 86400000;
    let rawRes;
    try {
      rawRes = JSON.parse(window.AndroidBridge.readFinanceSms(phonesCsv, sinceMs, 80, !!st.includeInbox));
    } catch (e) {
      if (!silent) toast('تعذر قراءة سجل SMS: ' + e.message, 'err');
      return { ok: false };
    }
    if (!rawRes || !rawRes.ok) {
      if (!silent) toast(rawRes?.error === 'NO_PERMISSION' ? 'يرجى منح إذن قراءة SMS' : ('تعذر الفحص: ' + (rawRes?.error || '')), 'warn');
      return { ok: false };
    }
    db.smsSettings.lastScanMs = Date.now();
    const parseCtx = getSmsParseCtx();
    const financialMsgs = [];
    for (const m of (rawRes.messages || [])) {
      const parsed = window.RMSmsParser.parseSingleMessage({
        smsId: m.id,
        address: m.address,
        body: m.body,
        dateMs: m.dateMs,
        type: m.type
      }, parseCtx);
      if (parsed && parsed.isFinancial) {
        financialMsgs.push(parsed);
      }
    }
    const res = enqueueParsedSmsItems(financialMsgs, { allowAutoApprove: true });
    saveDb();
    if (res.added > 0 || res.autoPosted > 0) {
      const parts = [];
      if (res.autoPosted > 0) parts.push(`تم ترحيل ${res.autoPosted} رسالة تلقائياً`);
      if (res.added > 0) parts.push(`التقط ${res.added} رسالة جديدة للمراجعة`);
      toast('📩 ' + parts.join(' • '), 'ok');
      if (ui.user) renderApp();
    } else if (!silent) {
      toast(res.skippedDup > 0 ? `تم فحص الرسائل — لا توجد رسائل تحويل جديدة (${res.skippedDup} تمت معالجتها سابقاً)` : 'لم يتم العثور على رسائل تحويل جديدة للمدير المالي في هذه الفترة', 'ok');
      if (ui.user && ui.tab === 'sms') renderApp();
    }
    return { ok: true, ...res };
  }

  function handleSharedSmsText(rawText) {
    const clean = String(rawText || '').trim();
    if (!clean || !window.RMSmsParser) return;
    const parsed = window.RMSmsParser.parseBatchText(clean, getSmsParseCtx());
    if (parsed.length > 0) {
      enqueueParsedSmsItems(parsed, { allowAutoApprove: false });
      toast(`📩 تم استلام وتحليل ${parsed.length} رسالة مشتركة — راجعها واضغط اعتماد`, 'ok');
      if (ui.user) switchTab('sms');
    }
  }

  function renderSmsCenter(root) {
    const st = db.smsSettings || {};
    const queue = db.smsQueue || [];
    const history = db.smsHistory || [];
    const isAndroid = hasNativeSms();
    const hasPerm = isAndroid ? window.AndroidBridge.hasSmsPermission() : false;
    const periodOpts = [...db.periods].sort((a, b) => (b.year - a.year) || (b.month - a.month));
    const readyHighCnt = queue.filter(q => q.confidence >= 90 && q.amount > 0 && q.centerId && q.catKey).length;

    root.innerHTML = `
      <!-- 1. ANDROID AUTO-SMS SETTINGS CARD -->
      <section class="card" style="border-color:var(--emerald-900);">
        <div class="card-head">
          <div>
            <h2 class="card-title">📩 القراءة التلقائية لرسائل المدير المالي (SMS)</h2>
            <div class="card-sub">يقرأ رسائل التحويل المرسلة لرقم المدير المالي فقط ويحلل المبلغ والمركز والعهدة والوقت بدقة تمنع أي خطأ</div>
          </div>
          <span class="badge ${hasPerm ? 'b-success' : 'b-gold'}">${isAndroid ? (hasPerm ? '✓ الإذن مفعّل' : '⚠ يحتاج إذن SMS') : 'وضع المتصفح / اللصق'}</span>
        </div>
        <div class="card-body">
          <div class="sms-grid">
            <div class="field" style="margin:0;">
              <label>رقم هاتف المدير المالي (أو عدة أرقام مفصولة بفاصلة)</label>
              <input id="sms-phones" class="input num" dir="ltr" style="text-align:left;" placeholder="مثال: 771234567 أو 777112233, 771234567" value="${esc(st.directorPhones || '')}" />
            </div>
            <div class="field" style="margin:0;">
              <label>فترة الفحص التلقائي للرسائل السابقة</label>
              <select id="sms-days" class="select">
                <option value="7" ${Number(st.lookbackDays) === 7 ? 'selected' : ''}>آخر 7 أيام</option>
                <option value="30" ${!st.lookbackDays || Number(st.lookbackDays) === 30 ? 'selected' : ''}>آخر 30 يوماً (موصى به)</option>
                <option value="90" ${Number(st.lookbackDays) === 90 ? 'selected' : ''}>آخر 90 يوماً</option>
              </select>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:10px;">
            <label style="display:flex;align-items:center;gap:8px;padding:9px 11px;border-radius:11px;background:var(--surface-2);border:1px solid var(--border);font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="sms-auto-scan" ${st.autoScan !== false ? 'checked' : ''} />
              <span>فحص تلقائي فور إرسال رسالة SMS أو فتح التطبيق</span>
            </label>
            <label style="display:flex;align-items:center;gap:8px;padding:9px 11px;border-radius:11px;background:var(--surface-2);border:1px solid var(--border);font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="sms-inc-inbox" ${st.includeInbox !== false ? 'checked' : ''} />
              <span>قراءة ردود التأكيد الواردة من المدير المالي أيضاً</span>
            </label>
            <label style="display:flex;align-items:center;gap:8px;padding:9px 11px;border-radius:11px;background:var(--surface-2);border:1px solid var(--border);font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="sms-scan-all" ${st.scanAllOutgoing ? 'checked' : ''} />
              <span>فحص كل رسائل الصادر التي تحتوي توجيه تحويل (حتى بدون تحديد رقم)</span>
            </label>
            <label style="display:flex;align-items:center;gap:8px;padding:9px 11px;border-radius:11px;background:var(--gold-soft);border:1px solid var(--gold);font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="sms-auto-approve" ${st.autoApprove100 ? 'checked' : ''} />
              <span><strong>تفريغ تلقائي فوري</strong> فقط للرسائل المطابقة 100% (وإلا تُعرض للمراجعة)</span>
            </label>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            <button type="button" id="sms-save-cfg" class="btn btn-primary btn-sm">💾 حفظ الإعدادات</button>
            ${isAndroid && !hasPerm ? `
              <button type="button" id="sms-req-perm" class="btn btn-gold btn-sm">🔓 تفعيل إذن قراءة رسائل SMS</button>
              <button type="button" id="sms-open-sys" class="btn btn-outline btn-sm">⚙ فتح أذونات التطبيق (سامسونج)</button>
            ` : ''}
            <button type="button" id="sms-scan-now" class="btn btn-gold btn-sm">🔄 فحص رسائل المدير المالي الآن</button>
          </div>

          ${isAndroid && !hasPerm ? `
            <div style="margin-top:10px;padding:9px 11px;border-radius:10px;background:var(--surface-2);font-size:11.5px;color:var(--ink-2);line-height:1.7;">
              <strong>ملاحظة لسامسونج (Android 13/14/15):</strong> إذا ظهرت رسالة «إعداد محظور» عند تفعيل إذن SMS، اضغط زر <strong>«⚙ فتح أذونات التطبيق»</strong> أعلاه ثم من النقاط الثلاث (⋮) أعلى الشاشة اختر <strong>«السماح بالإعدادات المحظورة»</strong> ثم فعّل إذن <strong>«الرسائل النصية (SMS)»</strong>.
            </div>
          ` : ''}
        </div>
      </section>

      <!-- 2. ZERO-ERROR REVIEW & APPROVAL QUEUE -->
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">✅ صندوق المراجعة والاعتماد الذكي (${queue.length})</h2>
            <div class="card-sub">راجع القراءة الذكية للرسالة وعدّل أي خانة إن لزم ثم اضغط اعتماد للتفريغ الفوري الموثّق</div>
          </div>
          ${readyHighCnt > 0 ? `<button type="button" id="sms-approve-all" class="btn btn-gold btn-sm">✓ اعتماد الكل المكتمل (${readyHighCnt})</button>` : ''}
        </div>
        <div class="card-body">
          ${queue.length === 0 ? `
            <div style="text-align:center;padding:18px 10px;color:var(--ink-3);font-size:13px;">
              لا توجد رسائل SMS معلّقة حالياً. أرسل رسالة للمدير المالي أو جرّب التحليل الذكي أدناه.
            </div>
          ` : queue.map((q, idx) => {
            const confClass = q.confidence >= 90 ? 'conf-high' : (q.confidence >= 70 ? 'conf-mid' : 'conf-low');
            const confBadge = q.confidence >= 90 ? 'b-success' : (q.confidence >= 70 ? 'b-gold' : 'b-danger');
            return `
              <div class="sms-card ${confClass}" data-sms-card="${esc(q.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                    <span class="badge ${confBadge} num">دقة القراءة ${q.confidence}%</span>
                    <span class="badge b-neutral">${esc(q.direction || 'SMS')}</span>
                    ${q.beneficiary ? `<span class="badge b-gold">مستفيد: ${esc(q.beneficiary)}</span>` : ''}
                  </div>
                  <span class="text-muted num" style="font-size:11px;">${esc(q.date)} • ${esc(q.time)}</span>
                </div>

                <div class="sms-quote">«${esc(q.rawBody)}»</div>

                ${(q.warnings && q.warnings.length) ? `<div class="sms-warn">${q.warnings.map(w => `⚠ ${esc(w)}`).join('<br/>')}</div>` : ''}

                <div class="sms-grid">
                  <div class="field" style="margin:0;">
                    <label>المركز / الفرع</label>
                    <select class="select" data-sms-f="centerId">
                      <option value="">— اختر المركز —</option>
                      ${db.centers.map(c => `<option value="${c.id}" ${Number(q.centerId) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field" style="margin:0;">
                    <label>نوع العهدة / البند</label>
                    <select class="select" data-sms-f="catKey">
                      ${db.categories.map(c => `<option value="${c.key}" ${q.catKey === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field" style="margin:0;">
                    <label>المبلغ (ر.ي)</label>
                    <input type="number" class="input num" data-sms-f="amount" value="${Number(q.amount || 0)}" min="0" step="1" />
                  </div>
                  <div class="field" style="margin:0;">
                    <label>الشهر المالي</label>
                    <select class="select" data-sms-f="periodId">
                      ${periodOpts.map(p => `<option value="${p.id}" ${Number(q.periodId) === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field" style="margin:0;">
                    <label>التاريخ</label>
                    <input type="date" class="input num" data-sms-f="date" value="${esc(q.date || today())}" />
                  </div>
                  <div class="field" style="margin:0;">
                    <label>الوقت الدقيق</label>
                    <input type="text" class="input num" data-sms-f="time" value="${esc(q.time || nowTime())}" dir="ltr" />
                  </div>
                </div>

                <div class="field" style="margin:8px 0 10px;">
                  <label>تفاصيل التوثيق والبيان (يُحفظ في كشف المركز وسجل التدقيق)</label>
                  <input type="text" class="input" data-sms-f="desc" value="${esc(q.desc || '')}" />
                </div>

                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" data-sms-approve="${esc(q.id)}">✓ اعتماد وتفريغ في الحساب</button>
                  <button type="button" class="btn btn-outline btn-sm" data-sms-reject="${esc(q.id)}">✕ تجاهل وحذف</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <!-- 3. PASTE / TEST / WHATSAPP SMART ANALYZER -->
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">🔍 التحليل الذكي الفوري (لصق رسالة SMS أو واتساب)</h2>
            <div class="card-sub">الصق رسالة واحدة أو عدة رسائل (كل سطر رسالة) ليتم تحليلها وتفريغها بدقة 100%</div>
          </div>
          <button type="button" id="sms-load-demo" class="btn btn-outline btn-xs">✨ تجربة الأمثلة الـ 4</button>
        </div>
        <div class="card-body">
          <textarea id="sms-paste-input" class="input" rows="4" placeholder="مثال: حول اثنين مليون و ٥٠٠ الف ل صنعاء مقابل صيانة معدات."></textarea>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button type="button" id="sms-parse-paste" class="btn btn-primary btn-sm">🔍 تحليل وإضافة لصندوق المراجعة</button>
            <button type="button" id="sms-clear-paste" class="btn btn-outline btn-sm">مسح النص</button>
          </div>
        </div>
      </section>

      <!-- 4. COMPOSE & SEND SMS DIRECTIVE TO FINANCIAL DIRECTOR + RECORD INSTANTLY -->
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">📤 إصدار رسالة تحويل للمدير المالي وتوثيقها مباشرة</h2>
            <div class="card-sub">يفتح تطبيق الرسائل بالنص الجاهز لرقم المدير المالي ويسجّل القيد موثّقاً في نفس اللحظة</div>
          </div>
        </div>
        <div class="card-body">
          <div class="sms-grid">
            <div class="field" style="margin:0;">
              <label>المركز / الفرع</label>
              <select id="smsc-center" class="select">
                ${db.centers.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin:0;">
              <label>نوع العهدة / البند</label>
              <select id="smsc-cat" class="select">
                ${db.categories.map(c => `<option value="${c.key}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin:0;">
              <label>المبلغ (ر.ي)</label>
              <input id="smsc-amt" type="number" class="input num" placeholder="1000000" min="1" />
            </div>
            <div class="field" style="margin:0;">
              <label>المستفيد / البيان الإضافي (اختياري)</label>
              <input id="smsc-note" type="text" class="input" placeholder="مثال: سلفة على مستحقات محمد أحمد / قيمة حديد" />
            </div>
          </div>
          <div id="smsc-preview" class="sms-quote" style="margin-top:10px;font-size:12.5px;"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="smsc-send-save" class="btn btn-gold btn-sm">📤 إرسال SMS للمدير المالي + تفريغ القيد فوراً</button>
            <button type="button" id="smsc-send-only" class="btn btn-outline btn-sm">✉ فتح الرسالة في SMS فقط</button>
          </div>
        </div>
      </section>

      <!-- 5. POSTED SMS AUDIT HISTORY WITH UNDO -->
      <section class="card">
        <div class="card-head">
          <h2 class="card-title">📜 سجل رسائل SMS المُرحَّلة والموثّقة (${history.length})</h2>
        </div>
        <div class="card-body">
          ${history.length === 0 ? `<div class="text-muted" style="font-size:12.5px;">لم يتم ترحيل أي رسائل SMS بعد.</div>` : history.slice(0, 30).map(h => `
            <div style="padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2);margin-bottom:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                <div>
                  <strong style="font-size:13px;">${esc(h.centerName)}</strong>
                  <span class="badge b-neutral" style="margin-right:4px;">${esc(h.catName)}</span>
                  <span class="badge b-success num">${fmt(h.amount)} ر.ي</span>
                  ${h.autoPosted ? `<span class="badge b-gold">تلقائي</span>` : ''}
                </div>
                <span class="text-muted num" style="font-size:11px;">${esc(h.ref)} • ${esc(h.date)} ${esc(h.time)}</span>
              </div>
              <div style="font-size:12px;color:var(--ink-2);margin-top:5px;">«${esc(h.rawBody || h.desc)}»</div>
              <div style="margin-top:7px;">
                <button type="button" class="btn btn-outline btn-xs" data-sms-undo="${h.txId}">↺ تراجع وإلغاء هذا القيد</button>
              </div>
            </div>
          `).join('')}
        </div>
      </section>
    `;

    // Bind Settings Controls
    const saveSmsCfg = () => {
      db.smsSettings = {
        ...(db.smsSettings || {}),
        directorPhones: document.getElementById('sms-phones').value.trim(),
        lookbackDays: Number(document.getElementById('sms-days').value || 30),
        autoScan: document.getElementById('sms-auto-scan').checked,
        includeInbox: document.getElementById('sms-inc-inbox').checked,
        scanAllOutgoing: document.getElementById('sms-scan-all').checked,
        autoApprove100: document.getElementById('sms-auto-approve').checked
      };
      saveDb();
    };
    document.getElementById('sms-save-cfg').onclick = () => { saveSmsCfg(); toast('✓ تم حفظ إعدادات رسائل المدير المالي', 'ok'); };
    const reqPermBtn = document.getElementById('sms-req-perm');
    if (reqPermBtn) reqPermBtn.onclick = () => { saveSmsCfg(); window.AndroidBridge.requestSmsPermission(); };
    const openSysBtn = document.getElementById('sms-open-sys');
    if (openSysBtn) openSysBtn.onclick = () => { window.AndroidBridge.openAppSettings(); };
    document.getElementById('sms-scan-now').onclick = () => { saveSmsCfg(); scanAndroidFinanceSms(false); };

    // Read updated card inputs cleanly
    const readCardFields = (cardEl, orig) => ({
      ...orig,
      centerId: Number(cardEl.querySelector('[data-sms-f="centerId"]').value || 0),
      catKey: cardEl.querySelector('[data-sms-f="catKey"]').value,
      amount: Number(cardEl.querySelector('[data-sms-f="amount"]').value || 0),
      periodId: Number(cardEl.querySelector('[data-sms-f="periodId"]').value || ui.periodId),
      date: cardEl.querySelector('[data-sms-f="date"]').value || today(),
      time: cardEl.querySelector('[data-sms-f="time"]').value || nowTime(),
      desc: cardEl.querySelector('[data-sms-f="desc"]').value.trim()
    });

    root.querySelectorAll('[data-sms-approve]').forEach(btn => {
      btn.onclick = () => {
        if (!can('write')) return toast('ليست لديك صلاحية الإدخال', 'err');
        const id = btn.dataset.smsApprove;
        const orig = (db.smsQueue || []).find(q => q.id === id);
        const cardEl = root.querySelector(`[data-sms-card="${CSS.escape(id)}"]`);
        if (!orig || !cardEl) return;
        const updated = readCardFields(cardEl, orig);
        if (!updated.centerId) return toast('يرجى اختيار المركز أو الفرع أولاً', 'err');
        if (!(updated.amount > 0)) return toast('يرجى إدخال مبلغ صحيح أكبر من صفر', 'err');
        if (postSmsItemToLedger(updated, false)) {
          const cName = db.centers.find(c => c.id === updated.centerId)?.name || '';
          toast(`✓ تم تفريغ ${fmt(updated.amount)} ر.ي في حساب ${cName} وتوثيقه بنجاح`, 'ok');
          renderApp();
        }
      };
    });

    root.querySelectorAll('[data-sms-reject]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.smsReject;
        db.smsQueue = (db.smsQueue || []).filter(q => q.id !== id);
        db.smsProcessedIds = db.smsProcessedIds || [];
        if (!db.smsProcessedIds.includes(id)) db.smsProcessedIds.unshift(id);
        saveDb();
        toast('تم تجاهل الرسالة ولن تظهر مجدداً', 'ok');
        renderApp();
      };
    });

    const approveAllBtn = document.getElementById('sms-approve-all');
    if (approveAllBtn) {
      approveAllBtn.onclick = () => {
        if (!can('write')) return toast('ليست لديك صلاحية الإدخال', 'err');
        const targets = (db.smsQueue || []).filter(q => q.confidence >= 90 && q.amount > 0 && q.centerId && q.catKey);
        let cnt = 0, sum = 0;
        for (const orig of targets) {
          const cardEl = root.querySelector(`[data-sms-card="${CSS.escape(orig.id)}"]`);
          const updated = cardEl ? readCardFields(cardEl, orig) : orig;
          if (postSmsItemToLedger(updated, false)) { cnt++; sum += Number(updated.amount || 0); }
        }
        toast(`✓ تم اعتماد وتفريغ ${cnt} رسالة بإجمالي ${fmt(sum)} ر.ي`, 'ok');
        renderApp();
      };
    }

    // Paste & Demo Test
    document.getElementById('sms-load-demo').onclick = () => {
      document.getElementById('sms-paste-input').value = [
        'حول مليون ل صيانة عمران عهدة عمل.',
        'حول اثنين مليون و ٥٠٠ الف ل صنعاء مقابل صيانة معدات.',
        'حول ٢٠٠ الف ل مجمد احمد وقيدها علد صيانة صعدة سلفة على مستحقاتة.',
        'حول ٨٠٠ الف قيمة حديد لصيانة يريم.'
      ].join('\n');
      toast('تم إدراج الأمثلة الـ 4 — اضغط «تحليل وإضافة لصندوق المراجعة»', 'ok');
    };
    document.getElementById('sms-clear-paste').onclick = () => { document.getElementById('sms-paste-input').value = ''; };
    document.getElementById('sms-parse-paste').onclick = () => {
      const txt = document.getElementById('sms-paste-input').value.trim();
      if (!txt) return toast('الصق نص الرسالة أولاً', 'warn');
      if (!window.RMSmsParser) return toast('محرك تحليل الرسائل غير محمّل', 'err');
      const parsed = window.RMSmsParser.parseBatchText(txt, getSmsParseCtx());
      // Allow re-testing pasted lines by giving fresh manual IDs if already processed
      const nowBase = Date.now();
      parsed.forEach((p, i) => {
        if ((db.smsProcessedIds || []).includes(p.id) || (db.smsQueue || []).some(q => q.id === p.id)) {
          p.id = p.id + '_' + (nowBase + i).toString(36);
        }
      });
      const res = enqueueParsedSmsItems(parsed, { allowAutoApprove: false });
      document.getElementById('sms-paste-input').value = '';
      toast(`✓ تم تحليل ${res.added} رسالة بدقة — راجعها في الصندوق أعلاه واضغط اعتماد`, 'ok');
      renderApp();
    };

    // Compose SMS directive live preview
    const buildComposeText = () => {
      const cId = Number(document.getElementById('smsc-center').value || 0);
      const catKey = document.getElementById('smsc-cat').value;
      const amt = Number(document.getElementById('smsc-amt').value || 0);
      const note = document.getElementById('smsc-note').value.trim();
      const cName = db.centers.find(c => c.id === cId)?.name || '';
      const catName = db.categories.find(c => c.key === catKey)?.name || '';
      const amtTxt = amt > 0 ? `${fmt(amt)} ريال` : '[المبلغ]';
      return `حول ${amtTxt} ل ${cName} — ${catName}${note ? ' (' + note + ')' : ''}.`;
    };
    const refreshPreview = () => { document.getElementById('smsc-preview').textContent = 'معاينة الرسالة: ' + buildComposeText(); };
    ['smsc-center', 'smsc-cat', 'smsc-amt', 'smsc-note'].forEach(id => {
      document.getElementById(id).addEventListener('input', refreshPreview);
      document.getElementById(id).addEventListener('change', refreshPreview);
    });
    refreshPreview();

    const openNativeSmsComposer = (body) => {
      const firstPhone = String((db.smsSettings && db.smsSettings.directorPhones) || '').split(/[,،;\n]+/)[0]?.trim() || '';
      if (window.AndroidBridge && typeof window.AndroidBridge.composeSms === 'function') {
        window.AndroidBridge.composeSms(firstPhone, body);
      } else {
        window.location.href = `sms:${encodeURIComponent(firstPhone)}?body=${encodeURIComponent(body)}`;
      }
    };
    document.getElementById('smsc-send-only').onclick = () => openNativeSmsComposer(buildComposeText());
    document.getElementById('smsc-send-save').onclick = () => {
      if (!can('write')) return toast('ليست لديك صلاحية الإدخال', 'err');
      const amt = Number(document.getElementById('smsc-amt').value || 0);
      const centerId = Number(document.getElementById('smsc-center').value || 0);
      const catKey = document.getElementById('smsc-cat').value;
      if (!(amt > 0) || !centerId) return toast('أدخل المبلغ والمركز أولاً', 'err');
      const body = buildComposeText();
      const item = {
        id: 'cmp_' + Date.now().toString(36),
        rawBody: body,
        address: String((db.smsSettings && db.smsSettings.directorPhones) || '').split(/[,،;\n]+/)[0]?.trim() || '',
        direction: 'صادرة من التطبيق للمدير المالي',
        amount: amt,
        centerId,
        centerName: db.centers.find(c => c.id === centerId)?.name || '',
        catKey,
        catName: db.categories.find(c => c.key === catKey)?.name || '',
        periodId: ui.periodId || db.periods[0]?.id || 1,
        date: today(),
        time: nowTime(),
        desc: `توجيه SMS مباشر — ${body}`
      };
      postSmsItemToLedger(item, false);
      toast('✓ تم توثيق القيد في الحساب وجارٍ فتح تطبيق SMS للإرسال', 'ok');
      openNativeSmsComposer(body);
      renderApp();
    };

    // Undo posted SMS transaction
    root.querySelectorAll('[data-sms-undo]').forEach(btn => {
      btn.onclick = () => {
        if (!can('delete')) return toast('ليست لديك صلاحية الحذف والتراجع', 'err');
        const txId = Number(btn.dataset.smsUndo);
        const h = (db.smsHistory || []).find(x => x.txId === txId);
        db.transactions = db.transactions.filter(t => t.id !== txId);
        db.smsHistory = (db.smsHistory || []).filter(x => x.txId !== txId);
        if (h) logAudit(`تراجع وإلغاء قيد SMS (${h.ref}): ${fmt(h.amount)} ر.ي — ${h.centerName}`);
        saveDb();
        toast('↺ تم التراجع وإلغاء القيد من حساب المركز بنجاح', 'ok');
        renderApp();
      };
    });
  }

  // ==================== VIEW 10: APP SETTINGS & SAFE DATA MANAGEMENT ====================
  function renderSettings(root) {
    const st = db.settings || { orgName: 'المؤسسة العامة للطرق والجسور', deptName: 'الإدارة العامة لصيانة الطرق', currency: 'ر.ي', dieselPrice: 475, defaultLedgerMode: 'auto', showSupp: true };
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const dbBytes = new TextEncoder().encode(JSON.stringify(db)).length;
    const dbKb = Math.max(1, Math.round(dbBytes / 1024));
    const sortedPeriods = [...db.periods].sort((a, b) => (b.year - a.year) || (b.month - a.month));
    const latest = sortedPeriods[0];
    let defY = latest ? latest.year : 2026;
    let defM = latest ? latest.month + 1 : 1;
    if (defM > 12) { defM = 1; defY++; }
    const activeWipePid = ui.periodId || sortedPeriods[0]?.id;

    root.innerHTML = `
      ${ui.undoSnapshot ? `
        <div class="card" style="border-color:var(--gold);background:var(--gold-soft);margin-bottom:12px;">
          <div class="card-body flex-between" style="padding:11px 14px;">
            <div>
              <strong style="font-size:13px;">نسخة الأمان التلقائية جاهزة</strong>
              <div class="text-muted" style="font-size:11.5px;">يمكنك التراجع عن آخر عملية مسح أو حفظ جماعي أو استيراد فوراً</div>
            </div>
            <button type="button" id="st-undo" class="btn btn-sm btn-danger">↺ تراجع واستعادة البيانات السابقة</button>
          </div>
        </div>
      ` : ''}

      <div class="grid-2">
        <!-- CARD 1: ADD MONTH / YEAR & MANAGE PERIODS -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">إضافة شهر أو سنة جديدة (${db.periods.length} فترة)</h2>
            <span class="badge b-gold">الفترات المالية</span>
          </div>
          <div class="card-body">
            ${(can('write') || can('structure')) ? `
              <div class="grid-2" style="margin-bottom:8px;">
                <div class="field" style="margin:0;">
                  <label>السنة</label>
                  <input id="st-py" type="number" min="2000" max="2100" class="input num" value="${defY}" />
                </div>
                <div class="field" style="margin:0;">
                  <label>الشهر</label>
                  <select id="st-pm" class="select">${arabicMonthOptionsHtml(defM)}</select>
                </div>
              </div>
              <div class="flex-gap" style="margin-bottom:12px;">
                <button type="button" id="st-add-month" class="btn btn-primary btn-sm" style="flex:1;">+ إضافة الشهر وفتحه</button>
                <button type="button" id="st-add-year" class="btn btn-gold btn-sm" style="flex:1;">+ إضافة سنة كاملة (12 شهراً)</button>
              </div>
            ` : '<div class="insight-card warning">صلاحيتك للعرض فقط.</div>'}

            <div style="font-weight:800;font-size:12px;margin-bottom:6px;color:var(--ink-2);">الفترات المسجلة حالياً</div>
            <div style="max-height:230px;overflow-y:auto;border:1px solid var(--border);border-radius:10px;padding:0 10px;">
              ${sortedPeriods.map(p => {
                const txCnt = db.transactions.filter(t => t.periodId === p.id).length;
                const prCnt = db.productions.filter(x => x.periodId === p.id).length;
                return `
                  <div class="flex-between" style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
                    <div>
                      <strong>${esc(p.label)}</strong>
                      <div class="text-muted num" style="font-size:10.5px;">${txCnt} حركة صرف • ${prCnt} مركز إنتاج</div>
                    </div>
                    <div class="flex-gap">
                      <button type="button" class="btn btn-xs" data-st-open="${p.id}">فتح</button>
                      <button type="button" class="btn btn-xs btn-gold" data-st-bulk="${p.id}">إدخال جماعي</button>
                      ${can('delete') && db.periods.length > 1 ? `<button type="button" class="btn btn-xs btn-danger" data-st-delp="${p.id}">حذف</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </section>

        <!-- CARD 2: SAFE DATA CLEARING & FACTORY RESET -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">مسح البيانات وإعادة الضبط</h2>
            <span class="badge b-danger">محمي بنسخة تراجع</span>
          </div>
          <div class="card-body">
            ${!can('delete') ? '<div class="insight-card warning">عمليات مسح البيانات تتطلب صلاحية مدير النظام أو المحاسب الرئيسي.</div>' : `
              <div class="field">
                <label>اختر الشهر المراد مسح بياناته</label>
                <select id="st-wipe-pid" class="select">
                  ${sortedPeriods.map(p => `<option value="${p.id}" ${p.id === activeWipePid ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
                </select>
              </div>
              <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
                <button type="button" id="st-wipe-m-exp" class="btn btn-sm" style="border-color:var(--danger);color:var(--danger);justify-content:flex-start;">
                  🗑 مسح مصروفات الشهر المحدد فقط (مع إبقاء الإنتاج)
                </button>
                <button type="button" id="st-wipe-m-prod" class="btn btn-sm" style="border-color:var(--danger);color:var(--danger);justify-content:flex-start;">
                  🗑 مسح إنتاج الشهر المحدد فقط (مع إبقاء المصروفات)
                </button>
                <button type="button" id="st-wipe-m-both" class="btn btn-sm" style="border-color:var(--danger);color:var(--danger);justify-content:flex-start;">
                  🗑 تفريغ الشهر المحدد بالكامل (مصروفات + إنتاج)
                </button>
              </div>

              <div class="settings-danger-box">
                <div style="font-weight:800;font-size:12.5px;color:var(--danger);margin-bottom:8px;">خيارات المسح الشامل وإعادة الضبط</div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <button type="button" id="st-wipe-all" class="btn btn-danger btn-sm" style="width:100%;">
                    🧹 مسح جميع المصروفات والإنتاج لكل الأشهر (البدء من الصفر)
                  </button>
                  <button type="button" id="st-factory-reset" class="btn btn-sm btn-gold" style="width:100%;">
                    ↺ إعادة ضبط المصنع (استعادة بيانات 2026 الرسمية المعتمدة)
                  </button>
                </div>
              </div>
            `}
          </div>
        </section>
      </div>

      <div class="grid-2" style="margin-top:12px;">
        <!-- CARD 3: ORGANIZATION & SYSTEM PREFERENCES -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">إعدادات المؤسسة والتطبيق</h2>
            <span class="badge b-info">هوية وتفضيلات</span>
          </div>
          <div class="card-body">
            <form id="st-org-form">
              <div class="field"><label>اسم المؤسسة / الجهة</label><input id="st-org" class="input" value="${esc(st.orgName)}" ${can('write') ? '' : 'readonly'} /></div>
              <div class="field"><label>الإدارة المختصة</label><input id="st-dept" class="input" value="${esc(st.deptName)}" ${can('write') ? '' : 'readonly'} /></div>
              <div class="grid-2">
                <div class="field"><label>العملة الافتراضية</label><input id="st-curr" class="input" value="${esc(st.currency || 'ر.ي')}" ${can('write') ? '' : 'readonly'} /></div>
                <div class="field"><label>سعر لتر الديزل الافتراضي</label><input id="st-diesel" type="number" class="input num" value="${Number(st.dieselPrice || 475)}" ${can('write') ? '' : 'readonly'} /></div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label>طريقة عرض الكشف الافتراضية</label>
                  <select id="st-lmode" class="select">
                    <option value="auto" ${st.defaultLedgerMode === 'auto' ? 'selected' : ''}>تلقائي (بطاقات للهاتف / جدول للشاشة)</option>
                    <option value="cards" ${st.defaultLedgerMode === 'cards' ? 'selected' : ''}>بطاقات المراكز دائماً</option>
                    <option value="table" ${st.defaultLedgerMode === 'table' ? 'selected' : ''}>الجدول التفصيلي الكامل دائماً</option>
                  </select>
                </div>
                <div class="field">
                  <label>الأعمدة المساندة (كمية الديزل...)</label>
                  <select id="st-supp" class="select">
                    <option value="1" ${ui.showSupp ? 'selected' : ''}>إظهار الأعمدة المساندة</option>
                    <option value="0" ${!ui.showSupp ? 'selected' : ''}>إخفاء الأعمدة المساندة</option>
                  </select>
                </div>
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;">💾 حفظ إعدادات التطبيق</button>
            </form>
          </div>
        </section>

        <!-- CARD 4: APPEARANCE, BACKUP & VERSION -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">المظهر والنسخ الاحتياطي ومعلومات التطبيق</h2>
            <span class="badge b-success num">v3.4.0</span>
          </div>
          <div class="card-body">
            <div class="flex-between" style="padding:10px 12px;border-radius:11px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:10px;">
              <div>
                <strong style="font-size:13px;">مظهر الواجهة</strong>
                <div class="text-muted" style="font-size:11.5px;">الحالي: ${isDark ? 'الوضع الداكن (الليلي)' : 'الوضع الفاتح التنفيذي'}</div>
              </div>
              <button type="button" id="st-toggle-theme" class="btn btn-sm btn-primary">${isDark ? '☀ تفعيل الفاتح' : '🌙 تفعيل الداكن'}</button>
            </div>

            <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:12px;">
              <div class="insight-card"><div class="text-muted" style="font-size:11px;">حجم البيانات</div><strong class="num" style="font-size:16px;">${dbKb} KB</strong></div>
              <div class="insight-card"><div class="text-muted" style="font-size:11px;">إجمالي السجلات</div><strong class="num" style="font-size:16px;">${fmt(db.transactions.length + db.productions.length)}</strong></div>
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;">
              <button type="button" class="btn btn-gold" data-st-go="sync" style="width:100%;">⇄ تصدير واستيراد ونقل قاعدة البيانات</button>
              <button type="button" class="btn" data-st-go="structure" style="width:100%;">إدارة المراكز وبنود الصرف</button>
              <button type="button" class="btn" data-st-go="users" style="width:100%;">المستخدمون والصلاحيات وسجل التدقيق</button>
            </div>
            <div class="text-muted" style="font-size:11px;margin-top:12px;text-align:center;">
              حسابات مراكز الصيانة — الإصدار <strong>v3.4.0</strong> • يعمل محلياً 100% بدون إنترنت
            </div>
          </div>
        </section>
      </div>
    `;

    const stUndo = document.getElementById('st-undo');
    if (stUndo) stUndo.onclick = () => {
      if (!ui.undoSnapshot) return;
      db = JSON.parse(ui.undoSnapshot);
      ui.undoSnapshot = null;
      saveDb();
      toast('تم التراجع واستعادة البيانات السابقة بنجاح ✓');
      renderApp();
    };

    const btnAddM = document.getElementById('st-add-month');
    if (btnAddM) btnAddM.onclick = () => {
      const p = addPeriodMonth(document.getElementById('st-py').value, document.getElementById('st-pm').value, true);
      if (p) renderApp();
    };
    const btnAddY = document.getElementById('st-add-year');
    if (btnAddY) btnAddY.onclick = () => {
      addFullYear(document.getElementById('st-py').value, true);
      renderApp();
    };

    root.querySelectorAll('[data-st-open]').forEach(b => b.onclick = () => {
      ui.scope = 'monthly';
      ui.periodId = Number(b.dataset.stOpen);
      const p = db.periods.find(x => x.id === ui.periodId);
      if (p) ui.year = p.year;
      switchTab('ledger');
    });
    root.querySelectorAll('[data-st-bulk]').forEach(b => b.onclick = () => {
      ui.bulkPid = Number(b.dataset.stBulk);
      ui.periodId = ui.bulkPid;
      ui.scope = 'monthly';
      ui.entryType = 'bulk';
      switchTab('entry');
    });
    root.querySelectorAll('[data-st-delp]').forEach(b => b.onclick = () => {
      const pid = Number(b.dataset.stDelp);
      const target = db.periods.find(x => x.id === pid);
      if (!target || db.periods.length <= 1) return;
      openConfirmWipeSheet({
        title: `حذف الفترة: ${target.label}`,
        message: `سيتم حذف الفترة «${target.label}» وجميع مصروفاتها وإنتاجها المسجل. هل تريد المتابعة؟`,
        confirmLabel: 'تأكيد حذف الفترة',
        onConfirm: () => {
          db.deletedPeriodKeys = db.deletedPeriodKeys || [];
          const pk = `${target.year}-${target.month}`;
          if (!db.deletedPeriodKeys.includes(pk)) db.deletedPeriodKeys.push(pk);
          db.periods = db.periods.filter(x => x.id !== pid);
          db.transactions = db.transactions.filter(t => t.periodId !== pid);
          db.productions = db.productions.filter(p => p.periodId !== pid);
          if (ui.periodId === pid) ui.periodId = db.periods[0]?.id;
          if (ui.bulkPid === pid) ui.bulkPid = db.periods[0]?.id;
          logAudit(`حذف فترة مالية: ${target.label}`);
          toast(`تم حذف ${target.label}`);
        }
      });
    });

    const getWipePeriod = () => db.periods.find(p => p.id === Number(document.getElementById('st-wipe-pid')?.value));

    const wExp = document.getElementById('st-wipe-m-exp');
    if (wExp) wExp.onclick = () => {
      const p = getWipePeriod(); if (!p) return;
      const cnt = db.transactions.filter(t => t.periodId === p.id).length;
      openConfirmWipeSheet({
        title: `مسح مصروفات ${p.label}`,
        message: `سيتم مسح جميع حركات الصرف لشهر «${p.label}» (${cnt} حركة) وتصفير المصروف الفعلي لهذا الشهر، مع الاحتفاظ بالإنتاج الشهري وباقي الأشهر.`,
        confirmLabel: 'تأكيد مسح مصروفات الشهر',
        onConfirm: () => {
          db.transactions = db.transactions.filter(t => t.periodId !== p.id);
          p.disbursed = 0;
          logAudit(`مسح جميع مصروفات شهر ${p.label} (${cnt} حركة)`);
          toast(`تم مسح مصروفات ${p.label} بنجاح`);
        }
      });
    };

    const wProd = document.getElementById('st-wipe-m-prod');
    if (wProd) wProd.onclick = () => {
      const p = getWipePeriod(); if (!p) return;
      const cnt = db.productions.filter(x => x.periodId === p.id).length;
      openConfirmWipeSheet({
        title: `مسح إنتاج ${p.label}`,
        message: `سيتم مسح جميع سجلات الإنتاج الشهري لشهر «${p.label}» (${cnt} سجل)، مع الاحتفاظ بالمصروفات وباقي الأشهر.`,
        confirmLabel: 'تأكيد مسح إنتاج الشهر',
        onConfirm: () => {
          db.productions = db.productions.filter(x => x.periodId !== p.id);
          logAudit(`مسح سجلات إنتاج شهر ${p.label} (${cnt} سجل)`);
          toast(`تم مسح إنتاج ${p.label} بنجاح`);
        }
      });
    };

    const wBoth = document.getElementById('st-wipe-m-both');
    if (wBoth) wBoth.onclick = () => {
      const p = getWipePeriod(); if (!p) return;
      openConfirmWipeSheet({
        title: `تفريغ ${p.label} بالكامل`,
        message: `سيتم تفريغ جميع المصروفات والإنتاج لشهر «${p.label}» مع الإبقاء على الشهر جاهزاً للإدخال الجديد.`,
        confirmLabel: 'تأكيد تفريغ الشهر',
        onConfirm: () => {
          db.transactions = db.transactions.filter(t => t.periodId !== p.id);
          db.productions = db.productions.filter(x => x.periodId !== p.id);
          p.disbursed = 0;
          logAudit(`تفريغ جميع بيانات شهر ${p.label} (صرف + إنتاج)`);
          toast(`تم تفريغ ${p.label} بالكامل`);
        }
      });
    };

    const wAll = document.getElementById('st-wipe-all');
    if (wAll) wAll.onclick = () => {
      openConfirmWipeSheet({
        title: 'مسح جميع المصروفات والإنتاج (البدء من الصفر)',
        message: `سيتم مسح جميع حركات الصرف (${fmt(db.transactions.length)}) وسجلات الإنتاج (${db.productions.length}) في كل الأشهر، مع الاحتفاظ بهيكل المراكز والفترات وبنود الصرف والمستخدمين.`,
        confirmLabel: 'تأكيد المسح الشامل والبدء من الصفر',
        onConfirm: () => {
          db.transactions = [];
          db.productions = [];
          db.periods.forEach(p => { p.disbursed = 0; });
          db.userWiped = true;
          logAudit('مسح شامل لجميع المصروفات والإنتاج (البدء من الصفر)');
          toast('تم مسح جميع المصروفات والإنتاج بنجاح — يمكنك التراجع في أي وقت');
        }
      });
    };

    const fReset = document.getElementById('st-factory-reset');
    if (fReset) fReset.onclick = () => {
      openConfirmWipeSheet({
        title: 'إعادة ضبط المصنع (بيانات 2026 الرسمية)',
        message: 'سيتم استعادة قاعدة البيانات الرسمية المعتمدة لعام 2026 (صرفيات الربع الرابع + إنتاج يونيو–ديسمبر) وإلغاء التعديلات المحلية.',
        confirmLabel: 'تأكيد استعادة البيانات الرسمية',
        onConfirm: () => {
          if (!SEED_PERIODS || !SEED_PERIODS.length) {
            try { localStorage.removeItem(STORE_KEY); } catch {}
            db = null;
            ui.user = null;
            document.getElementById('app-shell').classList.add('hidden');
            document.getElementById('auth-screen').classList.remove('hidden');
            toast('سجّل الدخول الآن لاستعادة بيانات 2026 الرسمية المشفّرة');
            return;
          }
          const curUser = ui.user;
          db = createInitialDb();
          ui.periodId = db.periods[0]?.id || 1;
          ui.bulkPid = ui.periodId;
          ui.year = db.periods[0]?.year || 2026;
          ui.scope = 'monthly';
          ui.user = db.users.find(u => u.username === curUser?.username) || db.users[0];
          logAudit('إعادة ضبط المصنع واستعادة بيانات 2026 الرسمية المعتمدة');
          toast('تمت استعادة البيانات الرسمية لعام 2026 بنجاح ✓');
        }
      });
    };

    const orgForm = document.getElementById('st-org-form');
    if (orgForm) orgForm.onsubmit = e => {
      e.preventDefault();
      db.settings = {
        orgName: document.getElementById('st-org').value.trim() || 'المؤسسة العامة للطرق والجسور',
        deptName: document.getElementById('st-dept').value.trim() || 'الإدارة العامة لصيانة الطرق',
        currency: document.getElementById('st-curr').value.trim() || 'ر.ي',
        dieselPrice: Number(document.getElementById('st-diesel').value || 475),
        defaultLedgerMode: document.getElementById('st-lmode').value,
        showSupp: document.getElementById('st-supp').value === '1'
      };
      ui.showSupp = db.settings.showSupp;
      if (db.settings.defaultLedgerMode !== 'auto') ui.ledgerMode = db.settings.defaultLedgerMode;
      logAudit(`تحديث إعدادات التطبيق (${db.settings.orgName})`);
      saveDb();
      toast('تم حفظ إعدادات التطبيق بنجاح ✓');
      renderApp();
    };

    const togTheme = document.getElementById('st-toggle-theme');
    if (togTheme) togTheme.onclick = () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
      safeStorageSet(THEME_KEY, dark ? 'light' : 'dark');
      renderApp();
    };

    root.querySelectorAll('[data-st-go]').forEach(b => b.onclick = () => switchTab(b.dataset.stGo));
  }

  // ==================== BOOT & EVENTS ====================
  function safeStorageGet(key) {
    try { return window.localStorage ? window.localStorage.getItem(key) : null; } catch { return null; }
  }
  function safeStorageSet(key, val) {
    try { if (window.localStorage) window.localStorage.setItem(key, val); } catch {}
  }

  function ensureDbSchema(targetDb) {
    if (!targetDb || typeof targetDb !== 'object') return;
    if (!Array.isArray(targetDb.productions)) targetDb.productions = [];
    if (!Array.isArray(targetDb.appliedPeriodRevs)) targetDb.appliedPeriodRevs = [];
    if (!Array.isArray(targetDb.deletedPeriodKeys)) targetDb.deletedPeriodKeys = [];
    if (!targetDb.settings || typeof targetDb.settings !== 'object') {
      targetDb.settings = {
        orgName: 'المؤسسة العامة للطرق والجسور',
        deptName: 'الإدارة العامة لصيانة الطرق',
        currency: 'ر.ي',
        dieselPrice: 475,
        defaultLedgerMode: 'auto',
        showSupp: true
      };
    }
    if (!targetDb.smsSettings || typeof targetDb.smsSettings !== 'object') {
      targetDb.smsSettings = {
        directorPhones: '',
        scanAllOutgoing: false,
        includeInbox: true,
        autoScan: true,
        autoApprove100: false,
        lookbackDays: 30,
        lastScanMs: 0,
        customRules: []
      };
    }
    if (!Array.isArray(targetDb.smsQueue)) targetDb.smsQueue = [];
    if (!Array.isArray(targetDb.smsProcessedIds)) targetDb.smsProcessedIds = [];
    if (!Array.isArray(targetDb.smsHistory)) targetDb.smsHistory = [];
  }

  async function performLogin(rawUname, rawPass) {
    const uname = String(rawUname || '').trim().toLowerCase();
    const pass = String(rawPass || '').trim()
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
    const err = document.getElementById('l-err');
    const submitBtn = document.querySelector('#login-form button[type="submit"]');
    if (err) err.classList.add('hidden');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'جارٍ فك التشفير والتحقق...'; }
    try {
      const needsUpgrade = !db || (!db.userWiped && (
        !db.appliedProdBatches ||
        !db.appliedProdBatches.includes('prod_2026_12_2026-12-24_r2') ||
        !db.appliedProdBatches.includes('prod_2026_06_2026-06-30_r2') ||
        !db.appliedPeriodRevs ||
        !db.appliedPeriodRevs.includes('period_2026_12_r3')
      ));
      if (!db || !db.periods || db.periods.length < 7 || needsUpgrade) {
        const hasNative = !!(window.AndroidBridge && typeof window.AndroidBridge.unlockVault === 'function');
        if (!hasNative && (!window.crypto || !window.crypto.subtle)) {
          throw new Error('يرجى فتح التطبيق عبر اتصال آمن (HTTPS)');
        }
        const unlocked = await window.RMVaultUnlock(uname, pass);
        if (!unlocked) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
        window.RM_SEED = unlocked;
        DEFAULT_CATEGORIES = unlocked.DEFAULT_CATEGORIES;
        SEED_PERIODS = unlocked.SEED_PERIODS;
        if (!db) { db = createInitialDb(); } else { migrateDb(db); }
        ensureDbSchema(db);
        saveDb();
        ui.periodId = db.periods[0]?.id || 1;
        ui.year = db.periods[0]?.year || 2026;
        ui.centerViewId = db.centers[0]?.id || 1;
      } else {
        ensureDbSchema(db);
      }
      const found = db.users.find(u => u.username === uname && u.active && u.passHash === simpleHash(pass));
      if (!found) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
      ui.user = found;
      logAudit('تسجيل دخول آمن: ' + found.name);
      saveDb();
      document.getElementById('auth-screen').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      switchTab('home');
      try {
        if (window.AndroidBridge && typeof window.AndroidBridge.consumeSharedText === 'function') {
          const shared = window.AndroidBridge.consumeSharedText();
          if (shared) handleSharedSmsText(shared);
        }
        if (hasNativeSms() && window.AndroidBridge.hasSmsPermission() && db.smsSettings && db.smsSettings.autoScan !== false) {
          setTimeout(() => scanAndroidFinanceSms(true), 400);
        }
      } catch {}
      return true;
    } catch (e) {
      if (err) { err.textContent = e.message || 'اسم المستخدم أو كلمة المرور غير صحيحة'; err.classList.remove('hidden'); }
      return false;
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'الدخول إلى النظام'; }
    }
  }

  function init() {
    window.__rmOnSmsChange = () => {
      try {
        if (ui.user && db && db.smsSettings && db.smsSettings.autoScan !== false) {
          scanAndroidFinanceSms(true);
        }
      } catch {}
    };
    window.__rmOnSmsPermission = (granted) => {
      try {
        toast(granted ? '✓ تم تفعيل إذن قراءة رسائل المدير المالي بنجاح' : 'لم يتم منح إذن SMS — يمكنك استخدام المشاركة أو اللصق الذكي', granted ? 'ok' : 'warn');
        if (granted && ui.user) scanAndroidFinanceSms(false);
        else if (ui.user && ui.tab === 'sms') renderApp();
      } catch {}
    };
    window.__rmOnSharedText = (txt) => {
      try {
        if (ui.user) handleSharedSmsText(txt);
      } catch {}
    };
    try {
      if (location.protocol === 'https:' && 'serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      }
    } catch {}
    try {
      const isStandalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
      const iosBox = document.getElementById('ios-install-box');
      if (isStandalone && iosBox) iosBox.classList.add('hidden');
    } catch {}
    const tpBtn = document.getElementById('btn-toggle-pass');
    if (tpBtn) tpBtn.onclick = () => {
      const pi = document.getElementById('l-pass');
      const show = pi.type === 'password';
      pi.type = show ? 'text' : 'password';
      tpBtn.textContent = show ? 'إخفاء' : 'إظهار';
    };
    if (safeStorageGet(THEME_KEY) === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.onsubmit = e => {
        e.preventDefault();
        performLogin(document.getElementById('l-user').value.trim(), document.getElementById('l-pass').value);
      };
    }
    const doLock = () => {
      ui.user = null;
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('auth-screen').classList.remove('hidden');
    };
    const sbLock = document.getElementById('sb-lock');
    if (sbLock) sbLock.onclick = doLock;
    const topLock = document.getElementById('btn-lock-top');
    if (topLock) topLock.onclick = doLock;
    const btnTheme = document.getElementById('btn-theme');
    if (btnTheme) btnTheme.onclick = () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
      safeStorageSet(THEME_KEY, dark ? 'light' : 'dark');
      renderApp();
    };
    const btnSet = document.getElementById('btn-settings');
    if (btnSet) btnSet.onclick = () => switchTab('settings');
    const btnPP = document.getElementById('btn-period-picker');
    if (btnPP) btnPP.onclick = openPeriodPickerSheet;
    document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
    window.addEventListener('resize', () => { clearTimeout(window.__rmR); window.__rmR = setTimeout(() => { if (ui.user) renderApp(); }, 180); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
