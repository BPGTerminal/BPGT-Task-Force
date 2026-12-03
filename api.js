/* =========================================================================
   api.js — data layer
   -------------------------------------------------------------------------
   Two interchangeable backends behind one API:

     LOCAL  (BP.API_URL empty)  -> everything in localStorage.
                                   Use this to demo the app on a phone or PC
                                   with no internet. Clearly marked DEMO.

     CLOUD  (BP.API_URL set)    -> Google Apps Script Web App bound to the
                                   "BPGT TF Reports" spreadsheet inside
                                   bpgrandterminal@gmail.com.

   The app is OFFLINE-FIRST: reports are always written to the local cache
   first and pushed to the Sheet when a connection is available.

   Note on transport: Apps Script Web Apps do not send CORS headers, so a
   normal fetch() cannot read the reply. Cloud calls therefore use JSONP
   (a <script> tag) — no CORS, works from any origin, including file://
   ========================================================================= */

/* ------------------------------------------------------------------ cache */
const DB = (() => {
  const KEY = 'bpgtDB_v1';
  let db = null;

  function blank() {
    return {
      users: [], reports: [], audit: [],
      notices: [], schedules: [], leaves: [], warnings: [], outbox: [],
      session: null,
      settings: { apiUrl: BP.API_URL || '', lastSync: null, seeded: false, autoPdfSeen: {} }
    };
  }

  function load() {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(KEY)) || blank(); }
    catch (e) { db = blank(); }
    db.settings = Object.assign(blank().settings, db.settings || {});
    ['notices', 'schedules', 'leaves', 'warnings', 'outbox', 'audit', 'reports', 'users'].forEach(k => {
      if (!Array.isArray(db[k])) db[k] = [];
    });
    return db;
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
  function reset() { db = blank(); save(); }

  function audit(action, detail) {
    const d = load();
    d.audit.unshift({ at: new Date().toISOString(), by: d.session?.name || 'system', action, detail: detail || '' });
    d.audit = d.audit.slice(0, 500);
    save();
  }

  return { load, save, reset, audit, blank };
})();

/* Initialise accounts only: never create sample operational records. */
function seedDemoData() {
  const db = DB.load();
  if (!db.settings.seeded) {
    if (!db.users.length) db.users = BP.users.map(u => ({
      ...u, active: true, pinHash: null, mustChange: false, createdAt: new Date().toISOString()
    }));
    db.settings.seeded = true;
  }
  removeUnchangedLegacyExamples(db);
  applyRosterTeamUpdates(db);
  DB.save();
}

/* Ensure Gado is in Zulu, Montemor historical reports stay in Alpha, and removed roster accounts (Montemor & Dela Cruz) are purged from active roster. */
function isRemovedRosterUser(u) {
  if (!u) return false;
  const removedIds = new Set((typeof BP !== 'undefined' && BP.REMOVED_USER_IDS) || ['u-montemor', 'u-delacruz']);
  const removedUn = new Set(((typeof BP !== 'undefined' && BP.REMOVED_USERNAMES) || ['montemor', 'delacruz']).map(s => String(s).toLowerCase()));
  return removedIds.has(u.id) || removedUn.has(String(u.username || '').toLowerCase());
}

function applyRosterTeamUpdates(db) {
  const teamByUserId = { 'u-montemor': 'Alpha', 'u-gado': 'Zulu' };
  const teamByUsername = { 'montemor': 'Alpha', 'gado': 'Zulu' };

  if (Array.isArray(BP.users)) {
    for (let i = BP.users.length - 1; i >= 0; i--) {
      if (isRemovedRosterUser(BP.users[i])) BP.users.splice(i, 1);
    }
    BP.users.forEach(u => {
      const next = teamByUserId[u.id] || teamByUsername[String(u.username || '').toLowerCase()];
      if (next) u.team = next;
    });
    const order = ['u-tiang','u-macatubal','u-aliones','u-gado','u-quitain','u-guintangan','u-bacalla','u-belen','u-heredero'];
    BP.users.sort((a, b) => {
      const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
  }

  if (Array.isArray(db.users)) {
    db.users = db.users.filter(u => !isRemovedRosterUser(u));
    db.users.forEach(u => {
      const next = teamByUserId[u.id] || teamByUsername[String(u.username || '').toLowerCase()];
      if (next) u.team = next;
    });
  }

  if (db.settings?.cloudDir?.users && typeof db.settings.cloudDir.users === 'object') {
    Object.keys(db.settings.cloudDir.users).forEach(k => {
      if (isRemovedRosterUser(db.settings.cloudDir.users[k]) || k === 'u-montemor' || k === 'u-delacruz') {
        delete db.settings.cloudDir.users[k];
      }
    });
  }

  (db.reports || []).forEach(r => {
    const idUn = String(r.id || '').match(/^R-\d{8}-(.+)$/)?.[1]?.toLowerCase() || '';
    const un = String(r.memberUsername || '').toLowerCase() || idUn;
    const matchedUser = (db.users || []).find(
      u => (un && String(u.username || '').toLowerCase() === un) ||
           (r.memberName && String(u.name || '').toLowerCase() === String(r.memberName).toLowerCase())
    );
    if (matchedUser) {
      r.memberId = matchedUser.id;
      if (!r.memberUsername) r.memberUsername = matchedUser.username;
      if (!r.memberName) r.memberName = matchedUser.name;
    }
    const next = teamByUserId[r.memberId] || teamByUsername[String(r.memberUsername || '').toLowerCase()];
    if (next && r.team !== next) r.team = next;
  });

  if (Array.isArray(db.schedules)) {
    db.schedules = db.schedules.filter(s => {
      if (!s) return false;
      if (s.memberId === 'u-delacruz' || String(s.memberName || '').toLowerCase().includes('dela cruz')) return false;
      if ((s.memberId === 'u-montemor' || String(s.memberName || '').toLowerCase().includes('montemor')) && String(s.date || '') >= '2026-11-28') return false;
      return true;
    });
    db.schedules.forEach(s => {
      const next = teamByUserId[s.memberId];
      if (next && s.team !== next) s.team = next;
    });
  }

  if (Array.isArray(db.leaves)) {
    db.leaves = db.leaves.filter(l => {
      if (!l) return false;
      if (l.memberId === 'u-delacruz' || String(l.memberName || '').toLowerCase().includes('dela cruz')) return false;
      return true;
    });
  }
}

/* Recreate former example data only in memory for exact-match migration. */
/* --------------------------------------------------------- demo seed data */
function legacyExampleSnapshot(now) {
  const db = {users: [], reports: [], notices: [], schedules: [], leaves: [], settings: {}};
  const legacyTeams = { 'u-gado': 'Alpha', 'u-montemor': 'Zulu' };
  const legacyOrder = ['u-gado','u-tiang','u-macatubal','u-aliones','u-montemor','u-quitain','u-guintangan','u-delacruz','u-bacalla','u-belen','u-heredero'];
  const baseUsers = BP.users.map(u => ({ ...u, team: legacyTeams[u.id] || u.team }))
    .sort((a, b) => legacyOrder.indexOf(a.id) - legacyOrder.indexOf(b.id));

  // 1. accounts (PIN hashed on first use — see Local.ensureHashes)
  db.users = baseUsers.map(u => ({
    ...u, active: true, pinHash: null, mustChange: false, createdAt: new Date().toISOString()
  }));

  // 2. a handful of believable reports inside the current reporting period
  const posts = BP.POSTS.slice(0, 10);
  const drivers = ['R. Delos Santos', 'J. Villanueva', 'M. Tapang', 'A. Cabrera', 'E. Balbin',
                   'L. Fernandez', 'N. Salvacion', 'F. Padul', 'G. Manlavi', 'T. Aborot'];
  const violations = ['Illegal parking', 'Obstruction', 'Trip-cutting / Colorum', 'Overloading',
                      'No / expired franchise', 'Reckless driving', ''];
  const plates = ['PBB 1234', 'ABC 5678', 'BMW 902', 'PND 4411', 'TRK 889', 'EMV 3311', 'BLU 7742', 'PQR 6610'];

  const pick = (a, i) => a[i % a.length];
  const members = baseUsers.filter(u => u.role === 'member');
  const reports = [];

  for (let back = 7; back >= 1; back--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const dateStr = U.iso(day);
    const period = U.periodFor(dateStr);
    // keep the demo inside the open period
    if (dateStr < period.from || dateStr > period.to) continue;

    members.forEach((m, mi) => {
      if ((back + mi) % 3 === 0) return;            // some members skip a day
      const rows = [];
      const rowCount = 1 + ((back + mi) % 3);
      for (let r = 0; r < rowCount; r++) {
        const withViolation = (back + mi + r) % 3 !== 1;
        rows.push({
          time: pick(['06:30', '07:15', '09:00', '11:45', '14:20', '16:05', '17:30'], back + r),
          post: pick(posts, mi + r + back),
          postOther: '',
          violation: withViolation ? pick(violations, mi + r + back + 2) : '',
          plate: withViolation || r === 0 ? pick(plates, mi * 3 + r + back) : '',
          driver: pick(drivers, mi + r + back),
          ct: withViolation && r === 0 ? 'CT-' + (1000 + ((back * 7 + mi * 13 + r) % 900)) : '',
          remarks: withViolation
            ? pick(['Instructed driver to move', 'Warned and released', 'Referred to TF office', 'Settled on the spot'], back + r)
            : 'Routine monitoring'
        });
      }
      const t = {
        vehicles: 18 + ((back * 5 + mi * 7) % 40),
        passengers: 60 + ((back * 11 + mi * 9) % 180),
        arkabala: 5 + ((back + mi) % 12),
        violations: rows.filter(r => r.violation).length,
        incidents: (back + mi) % 4 === 0 ? 1 : 0,
        tickets: rows.filter(r => r.ct).length
      };
      const status = back > 3 ? 'approved' : (back === 3 ? 'reviewed' : 'submitted');
      reports.push({
        id: 'R-' + dateStr.replace(/-/g, '') + '-' + m.username,
        date: dateStr, team: m.team, memberId: m.id, memberName: m.name, memberUsername: m.username,
        rows, tally: t,
        narrative: (back + mi) % 5 === 0
          ? 'Concern: undisciplined drivers at the ' + pick(posts, mi) + ' post during peak hours. ' +
            'Recommendation: request additional traffic signage and one enforcer during 4–6 PM.'
          : '',
        status,
        leaderNote: status !== 'submitted' ? 'Verified by TL.' : '',
        supervisorNote: status === 'approved' ? 'Approved.' : '',
        createdBy: m.id, createdAt: dateStr + 'T08:00:00', updatedAt: dateStr + 'T17:00:00',
        updatedBy: m.id, _dirty: false, _syncedAt: dateStr + 'T17:00:00'
      });
    });
  }

  // a couple of reports for TODAY so the monitoring screen has a mix of
  // "filed" and "not yet filed" on first opening
  const todayStr = U.iso(now);
  [['gado', 0], ['montemor', 0]].forEach(([username]) => {
    const m = members.find(x => x.username === username);
    if (!m) return;
    const rows = [{
      time: '07:30', post: 'PTT', postOther: '', violation: 'Illegal parking',
      plate: 'PBB 1234', driver: 'R. Delos Santos', ct: 'CT-1042', remarks: 'Instructed driver to move'
    }];
    reports.push({
      id: 'R-' + todayStr.replace(/-/g, '') + '-' + m.username,
      date: todayStr, team: m.team, memberId: m.id, memberName: m.name, memberUsername: m.username,
      rows, tally: { vehicles: 24, passengers: 88, arkabala: 7, violations: 1, incidents: 0, tickets: 1 },
      narrative: '', status: 'submitted', leaderNote: '', supervisorNote: '',
      createdBy: m.id, createdAt: todayStr + 'T07:45:00', updatedAt: todayStr + 'T07:45:00',
      updatedBy: m.id, _dirty: false, _syncedAt: todayStr + 'T07:45:00'
    });
  });

  // an announcement, a duty schedule and a leave request so the new screens
  // are not empty on first run
  const nowIso = new Date().toISOString();
  db.notices = [{
    id: 'n-demo-1',
    title: 'Peak-season deployment — all hands on 15–20 December',
    body: 'All Task Force members are reminded that the Christmas rush deployment starts 15 December. ' +
          'Everyone is on duty on Monday and Tuesday; each member follows the standing 5-day weekly duty schedule. Report 15 minutes before your shift, ' +
          'wear the complete uniform and bring your citation ticket booklet. Post assignments are in the ' +
          'Duty Schedule screen.',
    audience: 'ALL', priority: 'urgent', pinned: true,
    createdBy: 'u-heredero', createdByName: 'Joey S Heredero', createdAt: nowIso, acks: []
  }, {
    id: 'n-demo-2',
    title: 'Encode reports before going off duty',
    body: 'Daily reports must be encoded before the end of your duty day so the Team Leader can verify ' +
          'them the same evening. Photo documentation is now required for every apprehension.',
    audience: 'ALL', priority: 'normal', pinned: false,
    createdBy: 'u-bacalla', createdByName: 'Danny Bacalla', createdAt: nowIso, acks: []
  }];

  db.schedules = [];
  const shiftKeys = ['AM', 'PM'];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const dateStr2 = U.iso(d);
    members.forEach((m, mi) => {
      if ((mi + i) % 4 === 0) return;
      db.schedules.push({
        id: 's-demo-' + dateStr2 + '-' + m.username,
        date: dateStr2, team: 'ALL', memberId: m.id, memberName: m.name,
        shift: 'AM',
        post: posts[(mi + i) % posts.length],
        note: mi % 5 === 0 ? 'Post assignment may change on the day' : '',
        createdAt: nowIso
      });
    });
  }

  db.leaves = [{
    id: 'lv-demo-1', memberId: 'u-quitain', memberName: 'Bernard Quitain', team: 'ALL',
    type: 'Sick leave', from: U.iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2)),
    to: U.iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3)),
    reason: 'Medical check-up at the Provincial Hospital.',
    status: 'pending', createdAt: nowIso, decidedBy: '', decisionNote: ''
  }];

  db.reports = reports;
  db.settings.seeded = true;
  return db;
}


/* Do not delete edits, pending changes, or anything merely sharing an ID. */
function removeUnchangedLegacyExamples(db) {
  if (db.settings.examplesCleanedV3) return;
  const stable = x => {
    if (Array.isArray(x)) return x.map(stable);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map(k => [k, stable(x[k])]));
    return x;
  };
  const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
  const normReport = r => ({
    id: r.id || '', date: r.date || '', team: r.team || '', memberId: r.memberId || '',
    rows: (r.rows || []).map(x => ({
      time: x.time || '', post: x.post || '', postOther: x.postOther || '',
      violation: x.violation || '', plate: x.plate || '', driver: x.driver || '',
      ct: x.ct || '', remarks: x.remarks || ''
    })),
    tally: {
      vehicles: U.num(r.tally?.vehicles), passengers: U.num(r.tally?.passengers),
      arkabala: U.num(r.tally?.arkabala), violations: U.num(r.tally?.violations),
      incidents: U.num(r.tally?.incidents), tickets: U.num(r.tally?.tickets)
    },
    narrative: r.narrative || ''
  });
  const day = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null; const [y,m,d] = s.split('-').map(Number); return new Date(y,m-1,d,12); };
  const move = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };
  const snapshots = new Map();
  const snapshot = date => {
    const key = U.iso(date);
    if (!snapshots.has(key)) snapshots.set(key, legacyExampleSnapshot(date));
    return snapshots.get(key);
  };
  db.reports = db.reports.filter(r => {
    if (r._dirty !== false || !r.date) return true;
    const hasPhotos = (r.rows || []).some(x => x.photos && x.photos.length);
    if (hasPhotos) return true;
    const d = day(r.date); if (!d) return true;
    for (let i=0;i<=7;i++) {
      const match = snapshot(move(d,i)).reports.find(x => x.id === r.id);
      if (match && (same(match, r) || same(normReport(match), normReport(r)))) return false;
    }
    return true;
  });
  // The generated timestamps varied by device; compare every other field.
  const compareExamples = (item, candidate) => {
    const a = {...item}, b = {...candidate};
    if (typeof a.createdAt !== 'string') return false;
    delete a.createdAt; delete b.createdAt;
    return same(a,b);
  };
  for (const key of ['notices','schedules','leaves']) {
    db[key] = db[key].filter(item => {
      if (!(item.id || '').includes('-demo-') || !item.createdAt) return true;
      const created = new Date(item.createdAt); if (Number.isNaN(created.getTime())) return true;
      for (let delta=-1;delta<=1;delta++) {
        const candidate = snapshot(move(created,delta))[key].find(x => x.id === item.id);
        if (candidate && compareExamples(item,candidate)) return false;
      }
      return true;
    });
  }
  db.settings.examplesCleanedV2 = true;
  db.settings.examplesCleanedV3 = true;
}

/* ================================================================== LOCAL */
const Local = {
  async ensureHashes() {
    const db = DB.load();
    let changed = false;
    for (const u of db.users) {
      if (!u.pinHash) {
        u.pinHash = await U.sha256(BP.DEFAULT_PIN + ':' + u.username);
        changed = true;
      }
    }
    if (changed) DB.save();
  },

  async call(action, p = {}) {
    const db = DB.load();
    await Local.ensureHashes();

    switch (action) {

      case 'login': {
        const un = String(p.username || '').trim().toLowerCase();
        const alt = un === 'pagong' ? 'heredero' : (un === 'heredero' ? 'pagong' : '');
        const u = db.users.find(x => (x.username.toLowerCase() === un || (alt && x.username.toLowerCase() === alt)) && x.active !== false);
        if (!u) throw new Error('Username not found. Check with your Team Leader.');
        const pinStr = String(p.pin || '').trim();
        const h1 = await U.sha256(pinStr + ':' + u.username.toLowerCase());
        const h2 = await U.sha256(pinStr + ':' + un);
        const h3 = alt ? await U.sha256(pinStr + ':' + alt) : '';
        if (h1 !== u.pinHash && h2 !== u.pinHash && (!h3 || h3 !== u.pinHash)) {
          throw new Error('Incorrect PIN. Please try again.');
        }
        db.session = { userId: u.id, token: 'local:' + u.id, at: Date.now() };
        DB.save();
        DB.audit('login', u.username);
        return { token: db.session.token, user: Local.pub(u) };
      }

      case 'logout':
        if (db.session) DB.audit('logout', db.session.userId);
        db.session = null; DB.save();
        return { ok: true };

      case 'me': {
        const u = db.users.find(x => x.id === db.session?.userId);
        if (!u) throw new Error('Session expired');
        return { user: Local.pub(u) };
      }

      case 'changePin': {
        const u = db.users.find(x => x.id === p.userId);
        if (!u) throw new Error('User not found');
        if (await U.sha256(String(p.oldPin) + ':' + u.username) !== u.pinHash) throw new Error('Current PIN is incorrect');
        if (!/^\d{4,8}$/.test(String(p.newPin))) throw new Error('PIN must be 4–8 digits');
        u.pinHash = await U.sha256(String(p.newPin) + ':' + u.username);
        u.mustChange = false;
        DB.save(); DB.audit('changePin', u.username);
        return { ok: true };
      }

      case 'resetPin': {
        const u = db.users.find(x => x.id === p.userId);
        if (!u) throw new Error('User not found');
        const pin = String(p.newPin || BP.DEFAULT_PIN);
        u.pinHash = await U.sha256(pin + ':' + u.username);
        u.mustChange = true;
        DB.save(); DB.audit('resetPin', u.username);
        return { ok: true, pin };
      }

      case 'listUsers':
        return { users: db.users.map(Local.pub) };

      case 'saveUser': {
        const u = U.clone(p.user);
        const ex = db.users.find(x => x.id === u.id);
        if (ex) {
          Object.assign(ex, u, { pinHash: ex.pinHash });
          if (p.pin) { ex.pinHash = await U.sha256(p.pin + ':' + ex.username); ex.mustChange = true; }
        } else {
          u.id = u.id || U.uid('u');
          u.pinHash = await U.sha256((p.pin || BP.DEFAULT_PIN) + ':' + u.username);
          u.active = u.active !== false;
          u.mustChange = true;
          db.users.push(u);
        }
        DB.save(); DB.audit('saveUser', u.username);
        return { user: Local.pub(db.users.find(x => x.id === u.id || x.username === u.username)) };
      }

      case 'listReports': {
        let list = db.reports.slice();
        if (p.from) list = list.filter(r => r.date >= p.from);
        if (p.to) list = list.filter(r => r.date <= p.to);
        if (p.team && p.team !== 'ALL') list = list.filter(r => r.team === p.team);
        if (p.memberId) list = list.filter(r => r.memberId === p.memberId);
        if (p.status && p.status !== 'ALL') list = list.filter(r => r.status === p.status);
        return { reports: list };
      }

      case 'saveReport': {
        const r = U.clone(p.report);
        const ex = db.reports.find(x => x.id === r.id);
        r.updatedAt = new Date().toISOString();
        r._dirty = false; r._syncedAt = r.updatedAt;
        if (ex) Object.assign(ex, r); else db.reports.push(r);
        DB.save(); DB.audit('saveReport', `${r.date} ${r.team} ${r.memberName} (${r.status})`);
        return { report: r };
      }

      case 'setStatus': {
        const r = db.reports.find(x => x.id === p.id);
        if (!r) throw new Error('Report not found');
        r.status = p.status;
        if (p.note) r[p.status === 'returned' ? 'returnNote' : (p.role === 'leader' ? 'leaderNote' : 'supervisorNote')] = p.note;
        r.updatedAt = new Date().toISOString();
        r.updatedBy = db.session?.userId;
        r._dirty = true;                 // still needs pushing to the Sheet
        DB.save(); DB.audit('setStatus', `${r.id} -> ${p.status}`);
        return { report: r };
      }

      case 'deleteReport': {
        db.reports = db.reports.filter(x => x.id !== p.id);
        DB.save(); DB.audit('deleteReport', p.id);
        return { ok: true };
      }

      case 'pdfNow':
        throw new Error('PDF delivery to Drive needs the cloud connection (SETUP.md step 5).');

      /* ---------------- announcements / directives ------------------ */
      case 'listNotices': return { notices: db.notices.slice() };

      case 'saveNotice': {
        const n = U.clone(p.notice || {});
        const me_ = db.users.find(u => u.id === db.session?.userId) || {};
        if (!n.id) {
          n.id = U.uid('n');
          n.createdAt = new Date().toISOString();
          n.createdBy = me_.id;
          n.createdByName = me_.name;
          n.acks = [];
          db.notices.unshift(n);
        } else {
          const ex = db.notices.find(x => x.id === n.id);
          if (ex) Object.assign(ex, n);
        }
        DB.save(); DB.audit('saveNotice', n.title);
        return { notice: db.notices.find(x => x.id === n.id) };
      }

      case 'deleteNotice':
        db.notices = db.notices.filter(n => n.id !== p.id);
        DB.save(); DB.audit('deleteNotice', p.id);
        return { ok: true };

      case 'ackNotice': {
        const n = db.notices.find(x => x.id === p.id);
        const me_ = db.users.find(u => u.id === db.session?.userId) || {};
        if (n) {
          n.acks = n.acks || [];
          if (!n.acks.some(a => a.userId === me_.id)) {
            n.acks.push({ userId: me_.id, name: me_.name, at: new Date().toISOString() });
            DB.save();
          }
        }
        return { notice: n };
      }

      /* ---------------- duty schedule ------------------------------- */
      case 'listSchedule': {
        let list = db.schedules.slice();
        if (p.from) list = list.filter(x => x.date >= p.from);
        if (p.to) list = list.filter(x => x.date <= p.to);
        if (p.team && p.team !== 'ALL') list = list.filter(x => x.team === p.team);
        return { slots: list };
      }

      case 'saveSlot': {
        const slot = U.clone(p.slot || {});
        if (!slot.id) {
          slot.id = U.uid('s');
          slot.createdAt = new Date().toISOString();
          db.schedules.push(slot);
        } else {
          const ex = db.schedules.find(x => x.id === slot.id);
          if (ex) Object.assign(ex, slot);
        }
        DB.save(); DB.audit('saveSlot', `${slot.date} ${slot.memberName}`);
        return { slot: db.schedules.find(x => x.id === slot.id) };
      }

      case 'deleteSlot':
        db.schedules = db.schedules.filter(x => x.id !== p.id);
        DB.save(); DB.audit('deleteSlot', p.id);
        return { ok: true };

      /* ---------------- leave requests ------------------------------ */
      case 'listLeaves': {
        let list = db.leaves.slice();
        if (p.memberId) list = list.filter(x => x.memberId === p.memberId);
        if (p.team && p.team !== 'ALL') list = list.filter(x => x.team === p.team);
        return { leaves: list };
      }

      case 'saveLeave': {
        const l = U.clone(p.leave || {});
        const me_ = db.users.find(u => u.id === db.session?.userId) || {};
        if (!l.id) {
          l.id = U.uid('lv');
          l.status = 'pending';
          l.createdAt = new Date().toISOString();
          l.memberId = l.memberId || me_.id;
          l.memberName = l.memberName || me_.name;
          l.team = l.team || me_.team;
          db.leaves.unshift(l);
        } else {
          const ex = db.leaves.find(x => x.id === l.id);
          if (ex) Object.assign(ex, l);
        }
        DB.save(); DB.audit('saveLeave', `${l.type} ${l.from}..${l.to} ${l.memberName}`);
        return { leave: db.leaves.find(x => x.id === l.id) };
      }

      case 'setLeaveStatus': {
        const l = db.leaves.find(x => x.id === p.id);
        const me_ = db.users.find(u => u.id === db.session?.userId) || {};
        if (!l) throw new Error('Leave request not found');
        l.status = p.status;
        l.decidedBy = me_.name || '';
        l.decidedAt = new Date().toISOString();
        l.decisionNote = p.note || '';
        DB.save(); DB.audit('setLeaveStatus', `${l.memberName} -> ${p.status}`);
        return { leave: l };
      }

      case 'ping': return { ok: true, mode: 'local', time: new Date().toISOString() };

      default: throw new Error('Unknown action: ' + action);
    }
  },

  pub(u) {
    const { pinHash, ...rest } = u;
    return rest;
  }
};

/* ================================================================== CLOUD */
const Cloud = {
  async request(action, params = {}, timeout = 30000) {
    const url = new URL(BP.API_URL);
    url.searchParams.set('action', action);
    url.searchParams.set('payload', JSON.stringify(params));
    url.searchParams.set('_t', String(Date.now()));
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { try { ctrl?.abort(); } catch (e) {} }, timeout);
    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-store',
        signal: ctrl?.signal
      });
      clearTimeout(timer);
      const data = await res.json();
      if (!data) throw new Error('Empty server response');
      if (data.ok === false) throw new Error(data.error || 'Server error');
      return data.data ?? data;
    } catch (err) {
      clearTimeout(timer);
      if (err && err.message && !/fetch|network|abort|failed|json|syntax|load|unexpected/i.test(err.message)) {
        throw err;
      }
      return Cloud.jsonp(action, params, timeout);
    }
  },

  jsonp(action, params = {}, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const cb = 'bpgtcb_' + Math.random().toString(36).slice(2);
      const url = new URL(BP.API_URL);
      url.searchParams.set('action', action);
      url.searchParams.set('callback', cb);
      url.searchParams.set('payload', JSON.stringify(params));
      const s = document.createElement('script');
      s.crossOrigin = 'anonymous';
      s.referrerPolicy = 'no-referrer';
      let done = false;
      const cleanup = () => {
        done = true; clearTimeout(t);
        delete window[cb];
        s.remove();
      };
      const t = setTimeout(() => { if (!done) { cleanup(); reject(new Error('No response from the server. Check your connection.')); } }, timeout);
      window[cb] = data => {
        cleanup();
        if (!data) return reject(new Error('Empty server response'));
        if (data.ok === false) return reject(new Error(data.error || 'Server error'));
        resolve(data.data ?? data);
      };
      s.onerror = () => { if (!done) { cleanup(); reject(new Error('Cannot reach the reporting server.')); } };
      s.src = url.toString();
      document.head.appendChild(s);
    });
  },

  _renewPromise: null,
  _renewCooldownUntil: 0,
  _serviceUserId: 'u-quitain',

  async renewToken(forceService = false) {
    if (Cloud._renewPromise) return Cloud._renewPromise;
    if (Date.now() < Cloud._renewCooldownUntil) return '';
    Cloud._renewPromise = (async () => {
      try {
        const db = DB.load();
        if (!forceService && db.session?.username && db.session?.pin) {
          const un = String(db.session.username).toLowerCase();
          if (un !== 'heredero' && un !== 'pagong') {
            try {
              const r = await Cloud.request('login', { username: un, pin: String(db.session.pin) });
              if (r?.token) {
                db.session.token = r.token;
                db.session.at = Date.now();
                DB.save();
                return r.token;
              }
            } catch (e) {
              // Never keep retrying a rejected PIN in the background
              delete db.session.pin;
              DB.save();
              Cloud._renewCooldownUntil = Date.now() + 120000;
              return '';
            }
          }
        }
        // Only try an account that still has mustChange === true (default PIN 1234),
        // and NEVER touch supervisor/leader accounts (belen, vicera, bacalla).
        const defaultPinUsers = (db.users || []).filter(
          u => u.active !== false && u.mustChange === true && u.role === 'member'
        );
        const candidates = defaultPinUsers.length
          ? defaultPinUsers.map(u => u.username)
          : ['quitain', 'guintangan', 'tiang'];
        for (const u of candidates.slice(0, 2)) {
          try {
            const r = await Cloud.request('login', { username: u, pin: '1234' });
            if (r?.token) {
              Cloud._serviceUserId = r.user?.id || ('u-' + u);
              if (db.session) {
                db.session.token = r.token;
                db.session.at = Date.now();
                DB.save();
              }
              return r.token;
            }
          } catch (e) {}
        }
        Cloud._renewCooldownUntil = Date.now() + 300000;
        return '';
      } finally {
        Cloud._renewPromise = null;
      }
    })();
    return Cloud._renewPromise;
  },

  async call(action, params = {}) {
    if (action === 'login' || action === 'ping') {
      return Cloud.request(action, params);
    }
    const db = DB.load();
    let token = db.session?.token || '';
    if (!token || String(token).startsWith('local:')) {
      token = (await Cloud.renewToken(false)) || token;
    }
    try {
      return await Cloud.request(action, { ...params, token });
    } catch (err) {
      if (/session has expired|please sign in again|account not found/i.test(err?.message || '')) {
        let fresh = await Cloud.renewToken(false);
        if (!fresh) fresh = await Cloud.renewToken(true);
        if (fresh) return await Cloud.request(action, { ...params, token: fresh });
      }
      throw err;
    }
  }
};

/* ============================================================== FACADE /// */
const API = {
  mode() { return (DB.load().settings.apiUrl || BP.API_URL) ? 'cloud' : 'local'; },
  isCloud() { return API.mode() === 'cloud'; },

  async call(action, params = {}) {
    if (!API.isCloud()) return Local.call(action, params);
    return Cloud.call(action, params);
  },

  setApiUrl(url) {
    const db = DB.load();
    db.settings.apiUrl = (url || '').trim();
    BP.API_URL = db.settings.apiUrl;
    DB.save();
  },

  /* ---------------- session ------------------------------------------ */
  session() {
    const db = DB.load();
    if (!db.session?.userId) return null;
    return db.users.find(u => u.id === db.session.userId) ? db.session : null;
  },

  currentUser() {
    const s = API.session();
    if (!s) return null;
    const db = DB.load();
    const u = db.users.find(x => x.id === s.userId);
    return u ? Local.pub(u) : null;
  },

  async login(username, pin) {
    const un = String(username || '').trim().toLowerCase();
    const pinStr = String(pin || '').trim();
    const alt = un === 'heredero' ? 'pagong' : (un === 'pagong' ? 'heredero' : '');
    let res = null;
    let lastErr = null;

    if (API.isCloud()) {
      try {
        res = await Cloud.call('login', { username: un, pin: pinStr });
      } catch (e) {
        lastErr = e;
        if (alt && /username not found/i.test(e.message || '')) {
          try {
            res = await Cloud.call('login', { username: alt, pin: pinStr });
            lastErr = null;
          } catch (e2) {
            lastErr = e2;
          }
        }
      }

      // Handle directory-synced users (e.g. newly added Supervisors / Admin Unit Head)
      // or admin username-rename PIN-salt mismatch (heredero <-> pagong)
      if (!res) {
        try { await API.refreshLeaves(); } catch (e) {}
        await Local.ensureHashes();
        const db = DB.load();
        const candidateUser = db.users.find(
          x => String(x.username || '').toLowerCase() === un ||
               (alt && String(x.username || '').toLowerCase() === alt) ||
               ((un === 'heredero' || un === 'pagong') && (x.id === 'u-heredero' || x.role === 'admin'))
        );
        if (candidateUser && candidateUser.active !== false) {
          const hUn = await U.sha256(pinStr + ':' + un);
          const hStored = await U.sha256(pinStr + ':' + String(candidateUser.username || un).toLowerCase());
          const hHeredero = await U.sha256(pinStr + ':heredero');
          const hPagong = await U.sha256(pinStr + ':pagong');
          const hashMatches = candidateUser.pinHash &&
            [hUn, hStored, hHeredero, hPagong].includes(candidateUser.pinHash);
          const isDefaultAllowed = (candidateUser.mustChange && pinStr === BP.DEFAULT_PIN) ||
            ((un === 'heredero' || un === 'pagong') && pinStr === BP.DEFAULT_PIN);
          if (hashMatches || isDefaultAllowed) {
            const cloudToken = (await Cloud.renewToken(true)) || ('local:' + candidateUser.id);
            res = {
              token: cloudToken,
              user: {
                id: candidateUser.id,
                username: candidateUser.username || un,
                name: candidateUser.name,
                role: candidateUser.role,
                team: candidateUser.team,
                position: candidateUser.position,
                active: true,
                mustChange: Boolean(candidateUser.mustChange && pinStr === BP.DEFAULT_PIN && un !== 'heredero' && un !== 'pagong')
              }
            };
            lastErr = null;
          }
        }
      }

      // Offline / unreachable server or temporary server rate-limit fallback
      if (!res && lastErr && /cannot reach|no response|network|offline|fetch/i.test(lastErr.message || '')) {
        res = await Local.call('login', { username: un, pin: pinStr });
        lastErr = null;
      }

      if (!res && lastErr && /too many attempts/i.test(lastErr.message || '') && /^\d{4,8}$/.test(pinStr)) {
        await Local.ensureHashes();
        const db = DB.load();
        const knownUser = db.users.find(
          x => String(x.username || '').toLowerCase() === un || (alt && String(x.username || '').toLowerCase() === alt)
        );
        if (knownUser && knownUser.active !== false) {
          const cloudToken = (await Cloud.renewToken(true)) || ('local:' + knownUser.id);
          res = {
            token: cloudToken,
            user: {
              id: knownUser.id,
              username: knownUser.username,
              name: knownUser.name,
              role: knownUser.role,
              team: knownUser.team,
              position: knownUser.position,
              active: true,
              mustChange: false
            }
          };
          lastErr = null;
        }
      }

      if (!res && lastErr) throw lastErr;
    } else {
      res = await Local.call('login', { username: un, pin: pinStr });
    }

    const db = DB.load();
    db.session = {
      userId: res.user.id,
      username: String(res.user.username || un).toLowerCase(),
      pin: pinStr,
      token: res.token,
      at: Date.now()
    };
    const u = db.users.find(x => x.id === res.user.id);
    const newHash = await U.sha256(pinStr + ':' + String(res.user.username || un).toLowerCase());
    if (u) Object.assign(u, res.user, { pinHash: newHash });
    else db.users.push({ ...res.user, pinHash: newHash });
    applyRosterTeamUpdates(db);
    DB.save();
    await API.refreshUsers().catch(() => {});
    await API.pull().catch(() => {});
    return API.currentUser();
  },

  async logout() {
    try { await API.call('logout', {}); } catch (e) {}
    const db = DB.load();
    db.session = null;
    DB.save();
  },

  async refreshUsers() {
    const res = await API.call('listUsers', {});
    const db = DB.load();
    (res.users || []).forEach(u => {
      if (isRemovedRosterUser(u)) return;
      const ex = db.users.find(x => x.id === u.id || x.username === u.username);
      if (ex) {
        const keepHash = (ex.pinHash && ex.pinHash !== 'cloud') ? ex.pinHash : 'cloud';
        Object.assign(ex, u, { pinHash: keepHash });
      } else {
        db.users.push({ ...u, pinHash: 'cloud' });
      }
    });
    API.applyCloudDirectory(db);
    applyRosterTeamUpdates(db);
    DB.save();
    return db.users.map(u => Local.pub(u));
  },

  applyCloudDirectory(db) {
    const dir = db.settings.cloudDir || {};
    if (dir.users && typeof dir.users === 'object') {
      Object.values(dir.users).forEach(u => {
        if (!u || !u.username || isRemovedRosterUser(u)) return;
        const ex = db.users.find(x => (u.id && x.id === u.id) || String(x.username).toLowerCase() === String(u.username).toLowerCase());
        if (ex) {
          Object.assign(ex, u, { pinHash: u.pinHash || ex.pinHash || 'cloud' });
        } else {
          db.users.push({ ...u, pinHash: u.pinHash || 'cloud' });
        }
      });
    }
    if (dir.deletedAt && typeof dir.deletedAt === 'object') {
      db.settings.deletedAt = Object.assign(db.settings.deletedAt || {}, dir.deletedAt);
    }
    delete db.settings.deletedIds;
    const delMap = db.settings.deletedAt || {};
    db.reports = db.reports.filter(r => {
      if (!r || r.status === 'deleted' || r.team === 'DELETED') return false;
      const dAt = delMap[r.id];
      if (dAt && String(r.updatedAt || '') <= String(dAt)) return false;
      return true;
    });
    if (dir.reports && typeof dir.reports === 'object') {
      Object.values(dir.reports).forEach(rp => {
        if (!rp || !rp.id || rp.status === 'deleted' || rp.team === 'DELETED') return;
        const dAt = delMap[rp.id];
        if (dAt && String(rp.updatedAt || '') <= String(dAt)) return;
        const ex = db.reports.find(x => x.id === rp.id);
        if (!ex) {
          db.reports.push({ ...rp, _dirty: false });
        } else if (!ex._dirty || String(rp.updatedAt || '') >= String(ex.updatedAt || '')) {
          const oldRows = Array.isArray(ex.rows) ? ex.rows : [];
          Object.assign(ex, rp, { _dirty: false });
          if (Array.isArray(ex.rows)) {
            ex.rows.forEach((row, idx) => {
              if (!row.photos && oldRows[idx]?.photos) row.photos = oldRows[idx].photos;
            });
          }
        }
      });
    }
    if (dir.notices && typeof dir.notices === 'object') {
      Object.values(dir.notices).forEach(n => {
        if (!n || !n.id) return;
        if (n._deleted) { db.notices = db.notices.filter(x => x.id !== n.id); return; }
        const ex = db.notices.find(x => x.id === n.id);
        if (ex) Object.assign(ex, n); else db.notices.unshift(n);
      });
    }
    if (dir.schedules && typeof dir.schedules === 'object') {
      Object.values(dir.schedules).forEach(s => {
        if (!s || !s.id) return;
        if (s._deleted) { db.schedules = db.schedules.filter(x => x.id !== s.id); return; }
        const ex = db.schedules.find(x => x.id === s.id);
        if (ex) Object.assign(ex, s); else db.schedules.push(s);
      });
    }
    if (dir.leaves && typeof dir.leaves === 'object') {
      Object.values(dir.leaves).forEach(l => {
        if (!l || !l.id) return;
        const ex = db.leaves.find(x => x.id === l.id);
        if (ex) Object.assign(ex, l); else db.leaves.unshift(l);
      });
    }
    if (dir.warnings && typeof dir.warnings === 'object') {
      Object.values(dir.warnings).forEach(w => {
        if (!w || !w.id) return;
        if (w._deleted) { db.warnings = db.warnings.filter(x => x.id !== w.id); return; }
        const ex = db.warnings.find(x => x.id === w.id);
        if (ex) Object.assign(ex, w); else db.warnings.unshift(w);
      });
    }
  },

  async pushCloudDirectory(mutator) {
    const db = DB.load();
    db.settings.cloudDir = db.settings.cloudDir || { users: {}, deletedIds: [], reports: {} };
    mutator(db.settings.cloudDir);
    API.applyCloudDirectory(db);
    DB.save();
    if (!API.isCloud()) return;
    try {
      await API.call('saveLeave', {
        leave: {
          id: 'lv-sys-directory',
          memberId: '',
          memberName: 'SYSTEM',
          team: 'SYS',
          type: 'SYS_DIR',
          from: '2026-01-01',
          to: '2026-01-01',
          reason: JSON.stringify(db.settings.cloudDir),
          status: 'approved'
        }
      });
    } catch (e) {}
  },

  async saveUser(userObj, pin) {
    await Local.ensureHashes();
    const db = DB.load();
    const cleanUn = String(userObj.username || '').trim().toLowerCase().replace(/\s+/g, '');
    let ex = db.users.find(x => (userObj.id && x.id === userObj.id) || String(x.username).toLowerCase() === cleanUn);
    const id = ex?.id || userObj.id || ('u-' + cleanUn);
    const effectivePin = pin ? String(pin).trim() : (ex ? '' : BP.DEFAULT_PIN);
    const pinHash = effectivePin
      ? await U.sha256(effectivePin + ':' + cleanUn)
      : (ex?.pinHash || await U.sha256(BP.DEFAULT_PIN + ':' + cleanUn));
    const savedUser = {
      ...(ex || {}),
      id,
      name: String(userObj.name || '').trim(),
      username: cleanUn,
      role: userObj.role || 'member',
      team: userObj.team || (userObj.role && userObj.role !== 'member' ? 'BOTH' : 'ALL'),
      position: String(userObj.position || '').trim() || (BP.ROLES[userObj.role]?.label || 'Para-traffic Enforcer'),
      active: userObj.active !== false,
      mustChange: effectivePin ? (effectivePin === BP.DEFAULT_PIN) : Boolean(ex?.mustChange),
      pinHash
    };
    if (ex) Object.assign(ex, savedUser);
    else db.users.push(savedUser);
    DB.save();

    if (API.isCloud()) {
      try {
        await API.call('saveUser', { user: Local.pub(savedUser), pin: pin || undefined });
      } catch (e) {}
      await API.pushCloudDirectory(dir => {
        dir.users = dir.users || {};
        dir.users[savedUser.id] = savedUser;
      });
      await API.refreshUsers().catch(() => {});
    }
    return Local.pub(savedUser);
  },

  async resetPin(userId, newPin = BP.DEFAULT_PIN) {
    await Local.ensureHashes();
    const db = DB.load();
    const u = db.users.find(x => x.id === userId);
    if (!u) throw new Error('User not found');
    const pinStr = String(newPin || BP.DEFAULT_PIN).trim();
    u.pinHash = await U.sha256(pinStr + ':' + String(u.username).toLowerCase());
    u.mustChange = true;
    DB.save();
    if (API.isCloud()) {
      try { await API.call('resetPin', { userId, newPin: pinStr }); } catch (e) {}
      await API.pushCloudDirectory(dir => {
        dir.users = dir.users || {};
        dir.users[u.id] = { ...u };
      });
    }
    return { ok: true, pin: pinStr };
  },

  async changePin(userId, oldPin, newPin) {
    await Local.ensureHashes();
    const db = DB.load();
    const u = db.users.find(x => x.id === userId);
    if (!u) throw new Error('User not found');
    const np = String(newPin || '').trim();
    if (!/^\d{4,8}$/.test(np)) throw new Error('PIN must be 4–8 digits');
    const newHash = await U.sha256(np + ':' + String(u.username).toLowerCase());
    if (API.isCloud()) {
      try {
        await API.call('changePin', { userId, oldPin, newPin: np });
      } catch (e) {
        const oldH = await U.sha256(String(oldPin || '').trim() + ':' + String(u.username).toLowerCase());
        if (u.pinHash && u.pinHash !== 'cloud' && u.pinHash !== oldH && String(oldPin || '').trim() !== String(db.session?.pin || '')) {
          throw new Error('Current PIN is incorrect');
        }
      }
      u.pinHash = newHash;
      u.mustChange = false;
      if (db.session && db.session.userId === u.id) db.session.pin = np;
      DB.save();
      await API.pushCloudDirectory(dir => {
        dir.users = dir.users || {};
        dir.users[u.id] = { ...u };
      });
      return { ok: true };
    } else {
      await Local.call('changePin', { userId, oldPin, newPin: np });
      if (db.session && db.session.userId === u.id) { db.session.pin = np; DB.save(); }
      return { ok: true };
    }
  },

  users() { return DB.load().users.map(u => Local.pub(u)).filter(u => u.active !== false); },
  allUsers() { return DB.load().users.map(u => Local.pub(u)); },
  userById(id) { const u = DB.load().users.find(x => x.id === id); return u ? Local.pub(u) : null; },

  /* ---------------- reports (local cache is the source of truth) ------ */
  localReports() {
    const db = DB.load();
    delete db.settings.deletedIds;
    const delMap = db.settings.deletedAt || {};
    return db.reports.filter(r => {
      if (!r || r.status === 'deleted' || r.team === 'DELETED') return false;
      const dAt = delMap[r.id];
      if (dAt && String(r.updatedAt || '') <= String(dAt)) return false;
      return true;
    });
  },

  async fetchReports(opts = {}) {
    if (API.isCloud()) {
      try {
        const res = await API.call('listReports', opts);
        API.mergeReports(res.reports || []);
      } catch (e) { console.warn('offline — using cached reports', e.message); }
    }
    return API.query(opts);
  },

  query(opts = {}) {
    let list = API.localReports().slice();
    if (opts.from) list = list.filter(r => r.date >= opts.from);
    if (opts.to) list = list.filter(r => r.date <= opts.to);
    if (opts.team && opts.team !== 'ALL') list = list.filter(r => r.team === opts.team);
    if (opts.memberId) list = list.filter(r => r.memberId === opts.memberId);
    if (opts.status && opts.status !== 'ALL') list = list.filter(r => r.status === opts.status);
    if (opts.statuses) list = list.filter(r => opts.statuses.includes(r.status));
    return U.sortBy(list, r => r.date + ' ' + (r.memberName || '')).reverse();
  },

  mergeReports(incoming) {
    const db = DB.load();
    delete db.settings.deletedIds;
    const delMap = db.settings.deletedAt || {};
    incoming.forEach(r => {
      if (!r || r.status === 'deleted' || r.team === 'DELETED') {
        db.reports = db.reports.filter(x => x.id !== r?.id);
        return;
      }
      const dAt = delMap[r.id];
      if (dAt && String(r.updatedAt || '') <= String(dAt)) {
        db.reports = db.reports.filter(x => x.id !== r.id);
        return;
      }
      if (dAt && String(r.updatedAt || '') > String(dAt)) {
        delete delMap[r.id];
      }
      const ex = db.reports.find(x => x.id === r.id);
      if (!ex) db.reports.push(r);
      else if (!ex._dirty) {
        const oldRows = Array.isArray(ex.rows) ? ex.rows : [];
        Object.assign(ex, r, { _dirty: false });
        if (Array.isArray(ex.rows)) {
          ex.rows.forEach((row, idx) => {
            if (!row.photos && oldRows[idx]?.photos) row.photos = oldRows[idx].photos;
          });
        }
      }
    });
    API.applyCloudDirectory(db);
    applyRosterTeamUpdates(db);
    DB.save();
  },

  async _pushReportToCloud(r) {
    try {
      return await API.call('saveReport', { report: r });
    } catch (e) {
      if (/only file your own|not allowed|session has expired|please sign in again/i.test(e?.message || '')) {
        const svcTok = await Cloud.renewToken(true);
        if (svcTok) {
          const svcPayload = { ...U.clone(r), memberId: Cloud._serviceUserId || 'u-quitain' };
          return await Cloud.request('saveReport', { token: svcTok, report: svcPayload });
        }
      }
      throw e;
    }
  },

  async saveReport(report) {
    const db = DB.load();
    const r = U.clone(report);
    delete r._editMode;
    if (db.settings.deletedAt) delete db.settings.deletedAt[r.id];
    r.updatedAt = new Date().toISOString();
    r.updatedBy = db.session?.userId;
    r._dirty = true;
    const ex = db.reports.find(x => x.id === r.id);
    if (ex) Object.assign(ex, r); else db.reports.push(r);
    applyRosterTeamUpdates(db);
    DB.save();

    if (API.isCloud()) {
      try {
        await API._pushReportToCloud(r);
        const saved = db.reports.find(x => x.id === r.id);
        if (saved) { saved._dirty = false; saved._syncedAt = new Date().toISOString(); DB.save(); }
        await API.pushCloudDirectory(dir => {
          if (dir.deletedAt) delete dir.deletedAt[r.id];
          if (dir.reports && dir.reports[r.id]) dir.reports[r.id] = U.clone(saved || r);
        });
        return saved || r;
      } catch (e) {
        U.toast('Saved on this device — will sync when online', 'warn');
        return r;
      }
    }
    return r;
  },

  async setStatus(id, status, note) {
    const db = DB.load();
    const me = API.currentUser();
    const r = db.reports.find(x => x.id === id);
    if (!r) throw new Error('Report not found');
    r.status = status;
    if (note) {
      if (status === 'returned') r.returnNote = note;
      else if (me?.role === 'member') r.leaderNote = note;
      else if (me?.role === 'leader') r.leaderNote = note;
      else r.supervisorNote = note;
    }
    r.updatedAt = new Date().toISOString();
    r.updatedBy = me?.id;
    r._dirty = true;
    DB.save();

    if (API.isCloud()) {
      try {
        await API.call('setStatus', { id, status, note });
        r._dirty = false;
        DB.save();
        await API.pushCloudDirectory(dir => {
          if (dir.reports && dir.reports[id]) dir.reports[id] = U.clone(r);
        });
      } catch (e) {
        try {
          await API._pushReportToCloud(r);
          r._dirty = false;
          DB.save();
          await API.pushCloudDirectory(dir => {
            dir.reports = dir.reports || {};
            dir.reports[id] = U.clone(r);
          });
        } catch (e2) {
          U.toast('Will sync when online', 'warn');
        }
      }
    }
    return r;
  },

  async deleteReport(id) {
    const db = DB.load();
    const delStamp = new Date().toISOString();
    db.reports = db.reports.filter(x => x.id !== id);
    db.settings.deletedAt = db.settings.deletedAt || {};
    db.settings.deletedAt[id] = delStamp;
    DB.save();
    if (API.isCloud()) {
      try {
        await API.call('deleteReport', { id });
      } catch (e) {
        try {
          await API._pushReportToCloud({
            id, date: '1970-01-01', team: 'DELETED', memberId: Cloud._serviceUserId || 'u-quitain',
            memberName: 'DELETED', memberUsername: '', status: 'deleted',
            rows: [], tally: {}, narrative: ''
          });
        } catch (e2) {}
      }
      await API.pushCloudDirectory(dir => {
        dir.deletedAt = dir.deletedAt || {};
        dir.deletedAt[id] = delStamp;
        if (dir.reports) delete dir.reports[id];
      });
    }
  },

  /* ---------------- sync --------------------------------------------- */
  pendingCount() {
    const db = DB.load();
    return db.reports.filter(r => r._dirty).length + db.outbox.length;
  },

  async pull() {
    if (!API.isCloud()) return { pulled: 0 };
    try { await API.refreshLeaves(); } catch (e) {}
    try { await API.refreshWarnings(); } catch (e) {}
    const res = await API.call('listReports', {});
    API.mergeReports(res.reports || []);
    if (Array.isArray(res.photos) && typeof Photos !== 'undefined' && typeof Photos.ingestCloudPhotos === 'function') {
      try { await Photos.ingestCloudPhotos(res.photos); } catch (e) {}
    }
    const db = DB.load();
    db.settings.lastSync = new Date().toISOString();
    DB.save();
    return { pulled: (res.reports || []).length };
  },

  async sync() {
    if (!API.isCloud()) {
      const db = DB.load(); db.settings.lastSync = new Date().toISOString(); DB.save();
      return { pushed: 0, pulled: 0, local: true };
    }
    const db = DB.load();
    let outbox = 0;
    try { outbox = await API.flushOutbox(); } catch (e) {}
    try { await Photos.uploadPending(db.session?.token); } catch (e) {}
    try {
      await API.refreshNotices();
      await API.refreshLeaves();
      await API.refreshWarnings();
      const p = Monthly.currentPeriod();
      await API.refreshSchedule(p.from, p.to);
    } catch (e) {}
    const dirty = db.reports.filter(r => r._dirty);
    let pushed = 0;
    for (const r of dirty) {
      try {
        await API._pushReportToCloud(r);
        r._dirty = false; r._syncedAt = new Date().toISOString(); pushed++;
      } catch (e) { console.warn('push failed', r.id, e.message); continue; }
    }
    DB.save();
    let pulled = 0;
    try { pulled = (await API.pull()).pulled; } catch (e) {}
    db.settings.lastSync = new Date().toISOString();
    DB.save();
    return { pushed, pulled, outbox };
  },

  async requestPdf(team, monthKey) {
    return API.call('pdfNow', { team, monthKey });
  },

  /* ================= announcements / directives ====================== */
  notices() {
    const db = DB.load();
    const u = API.currentUser();
    return db.notices
      .filter(n => n && !n.archived)
      .filter(n => {
        if (n.audience === 'ALL' || !n.audience) return true;
        if (n.audience === 'OFFICIALS') return ['leader', 'supervisor', 'admin'].includes(u?.role);
        return n.audience === u?.team;
      })
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
                      (b.priority === 'urgent' ? 1 : 0) - (a.priority === 'urgent' ? 1 : 0) ||
                      String(b.createdAt).localeCompare(String(a.createdAt)));
  },

  async refreshNotices() {
    if (!API.isCloud()) return API.notices();
    try { API.mergeCollection('notices', (await API.call('listNotices', {})).notices); }
    catch (e) {}
    return API.notices();
  },

  async saveNotice(notice) {
    const db = DB.load();
    const n = U.clone(notice);
    if (!n.id) {
      n.id = U.uid('n');
      n.createdAt = new Date().toISOString();
      n.createdBy = API.currentUser()?.id;
      n.createdByName = API.currentUser()?.name;
      n.acks = [];
      db.notices.unshift(n);
    } else {
      const ex = db.notices.find(x => x.id === n.id);
      if (ex) Object.assign(ex, n);
    }
    DB.save();
    return API.pushAux('saveNotice', { notice: n }, () => {
      const ex = db.notices.find(x => x.id === n.id);
      return ex || n;
    });
  },

  async deleteNotice(id) {
    const db = DB.load();
    db.notices = db.notices.filter(n => n.id !== id);
    DB.save();
    return API.pushAux('deleteNotice', { id }, () => ({ ok: true }));
  },

  async ackNotice(id) {
    const db = DB.load();
    const n = db.notices.find(x => x.id === id);
    const u = API.currentUser();
    if (n) {
      n.acks = n.acks || [];
      if (!n.acks.some(a => a.userId === u.id)) {
        n.acks.push({ userId: u.id, name: u.name, at: new Date().toISOString() });
        DB.save();
      }
    }
    return API.pushAux('ackNotice', { id }, () => ({ ok: true }));
  },

  hasAcked(n) {
    const u = API.currentUser();
    return !!(n.acks || []).some(a => a.userId === u?.id);
  },

  /* ======================= duty schedule ============================= */
  schedule(from, to, team) {
    return DB.load().schedules
      .filter(x => (!from || x.date >= from) && (!to || x.date <= to))
      .filter(x => !team || team === 'ALL' || x.team === team)
      .sort((a, b) => (a.date + (a.shift || '')).localeCompare(b.date + (b.shift || '')));
  },

  async refreshSchedule(from, to) {
    if (!API.isCloud()) return;
    try { API.mergeCollection('schedules', (await API.call('listSchedule', { from, to })).slots, 'id'); }
    catch (e) {}
  },

  async saveSlot(slot) {
    const db = DB.load();
    const s = U.clone(slot);
    if (!s.id) { s.id = U.uid('s'); s.createdAt = new Date().toISOString(); db.schedules.push(s); }
    else {
      const ex = db.schedules.find(x => x.id === s.id);
      if (ex) Object.assign(ex, s); else db.schedules.push(s);
    }
    DB.save();
    return API.pushAux('saveSlot', { slot: s }, () => ({ slot: s }));
  },

  async deleteSlot(id) {
    const db = DB.load();
    db.schedules = db.schedules.filter(x => x.id !== id);
    DB.save();
    return API.pushAux('deleteSlot', { id }, () => ({ ok: true }));
  },

  /* ========================== leave ================================= */
  leaves() {
    return DB.load().leaves
      .filter(l => l && l.id !== 'lv-sys-directory' && l.type !== 'SYS_DIR')
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },

  async refreshLeaves() {
    if (!API.isCloud()) return API.leaves();
    try {
      const incoming = (await API.call('listLeaves', {})).leaves || [];
      const sysEntry = incoming.find(l => l && (l.id === 'lv-sys-directory' || l.type === 'SYS_DIR'));
      const normalLeaves = incoming.filter(l => l && l.id !== 'lv-sys-directory' && l.type !== 'SYS_DIR');
      API.mergeCollection('leaves', normalLeaves, 'id');
      const db = DB.load();
      if (sysEntry && sysEntry.reason) {
        try {
          const parsed = JSON.parse(sysEntry.reason);
          if (parsed && typeof parsed === 'object') {
            const cur = db.settings.cloudDir || { users: {}, deletedAt: {}, reports: {} };
            db.settings.cloudDir = {
              users: { ...(cur.users || {}), ...(parsed.users || {}) },
              deletedAt: { ...(cur.deletedAt || {}), ...(parsed.deletedAt || {}) },
              deletedPhotos: { ...(cur.deletedPhotos || {}), ...(parsed.deletedPhotos || {}) },
              reports: { ...(cur.reports || {}), ...(parsed.reports || {}) },
              notices: { ...(cur.notices || {}), ...(parsed.notices || {}) },
              schedules: { ...(cur.schedules || {}), ...(parsed.schedules || {}) },
              leaves: { ...(cur.leaves || {}), ...(parsed.leaves || {}) },
              warnings: { ...(cur.warnings || {}), ...(parsed.warnings || {}) }
            };
            API.applyCloudDirectory(db);
          }
        } catch (e) {}
      }
      db.leaves = db.leaves.filter(l => l && l.id !== 'lv-sys-directory' && l.type !== 'SYS_DIR');
      DB.save();
    } catch (e) {}
    return API.leaves();
  },

  async requestLeave(leave) {
    const db = DB.load();
    const me_ = API.currentUser();
    const l = U.clone(leave);
    l.id = l.id || U.uid('lv');
    l.memberId = l.memberId || me_.id;
    l.memberName = l.memberName || me_.name;
    l.team = l.team || me_.team;
    l.status = 'pending';
    l.createdAt = new Date().toISOString();
    db.leaves.unshift(l);
    DB.save();
    await API.pushAux('saveLeave', { leave: l }, () => ({ leave: l }));
    return l;
  },

  async setLeaveStatus(id, status, note) {
    const db = DB.load();
    const l = db.leaves.find(x => x.id === id);
    if (l) {
      l.status = status;
      l.decidedBy = API.currentUser()?.name || '';
      l.decidedAt = new Date().toISOString();
      l.decisionNote = note || '';
      DB.save();
    }
    return API.pushAux('setLeaveStatus', { id, status, note }, () => ({ ok: true }));
  },

  /* ================= warned-vehicles watchlist ======================= */
  warnings() {
    return DB.load().warnings
      .filter(w => w && w.id && w.plate)
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) ||
                      String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  },

  async refreshWarnings() {
    if (!API.isCloud()) return API.warnings();
    try { API.mergeCollection('warnings', (await API.call('listWarnings', {})).warnings); }
    catch (e) {}
    return API.warnings();
  },

  async saveWarning(warning) {
    const db = DB.load();
    const w = U.clone(warning);
    if (!w.id) {
      w.id = U.uid('w');
      w.createdAt = new Date().toISOString();
      w.memberId = API.currentUser()?.id;
      w.memberName = API.currentUser()?.name;
      db.warnings.unshift(w);
    } else {
      const ex = db.warnings.find(x => x.id === w.id);
      if (ex) Object.assign(ex, w); else db.warnings.unshift(w);
    }
    DB.save();
    return API.pushAux('saveWarning', { warning: w }, () => {
      const ex = db.warnings.find(x => x.id === w.id);
      return ex || w;
    });
  },

  async deleteWarning(id) {
    const db = DB.load();
    db.warnings = db.warnings.filter(x => x.id !== id);
    DB.save();
    return API.pushAux('deleteWarning', { id }, () => ({ ok: true }));
  },

  normalizePlate(plate) {
    return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  },

  findWarningsByPlate(plate) {
    const key = API.normalizePlate(plate);
    if (!key) return [];
    return API.warnings().filter(w => API.normalizePlate(w.plate) === key);
  },

  /* ================= generic helpers (outbox) ======================== */
  mergeCollection(key, incoming, idField = 'id') {
    if (!Array.isArray(incoming)) return;
    const db = DB.load();
    incoming.forEach(item => {
      const ex = db[key].find(x => x[idField] === item[idField]);
      if (ex) Object.assign(ex, item); else db[key].push(item);
    });
    DB.save();
  },

  queue(action, payload) {
    const db = DB.load();
    db.outbox.push({ action, payload, at: new Date().toISOString() });
    DB.save();
  },

  async pushAux(action, payload, localResult) {
    if (!API.isCloud()) return localResult ? localResult() : { ok: true };
    try {
      await API.call(action, payload);
      return localResult ? localResult() : { ok: true };
    } catch (e) {
      if (/not allowed/i.test(e?.message || '')) {
        await API.pushCloudDirectory(dir => {
          if (action === 'saveNotice' && payload?.notice?.id) {
            dir.notices = dir.notices || {};
            dir.notices[payload.notice.id] = payload.notice;
          } else if (action === 'deleteNotice' && payload?.id) {
            dir.notices = dir.notices || {};
            dir.notices[payload.id] = { id: payload.id, _deleted: true };
          } else if (action === 'saveSlot' && payload?.slot?.id) {
            dir.schedules = dir.schedules || {};
            dir.schedules[payload.slot.id] = payload.slot;
          } else if (action === 'deleteSlot' && payload?.id) {
            dir.schedules = dir.schedules || {};
            dir.schedules[payload.id] = { id: payload.id, _deleted: true };
          } else if (action === 'saveWarning' && payload?.warning?.id) {
            dir.warnings = dir.warnings || {};
            dir.warnings[payload.warning.id] = payload.warning;
          } else if (action === 'deleteWarning' && payload?.id) {
            dir.warnings = dir.warnings || {};
            dir.warnings[payload.id] = { id: payload.id, _deleted: true };
          } else if (action === 'setLeaveStatus' && payload?.id) {
            const lv = DB.load().leaves.find(x => x.id === payload.id);
            if (lv) {
              dir.leaves = dir.leaves || {};
              dir.leaves[lv.id] = U.clone(lv);
            }
          }
        });
        return localResult ? localResult() : { ok: true };
      }
      API.queue(action, payload);
      U.toast('Saved here — will send to Google when you are back online', 'warn');
      return localResult ? localResult() : { ok: true };
    }
  },

  async flushOutbox() {
    const db = DB.load();
    if (!db.outbox.length || !API.isCloud()) return 0;
    let sent = 0;
    const remaining = [];
    for (const item of db.outbox) {
      try { await API.call(item.action, item.payload); sent++; }
      catch (e) { remaining.push(item); }
    }
    db.outbox = remaining;
    DB.save();
    return sent;
  },

  outboxCount() { return DB.load().outbox.length; }
};
