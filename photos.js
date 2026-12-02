/* =========================================================================
   photos.js — photo documentation for every apprehension
   -------------------------------------------------------------------------
   • Images are compressed on the phone (thumb 520px + full 1280px, JPEG)
   • Stored in IndexedDB (not localStorage) so hundreds of photos fit
   • In CLOUD mode they are pushed to the Drive folder "BPGT Photos" with an
     old-school multipart form POST into a hidden iframe — the only way to
     cross the Apps Script origin without CORS. Apps Script answers with a
     tiny page that postMessage()s the Drive link back to us.
   ========================================================================= */

const Photos = (() => {
  const DB_NAME = 'bpgt-photos';
  const STORE = 'photos';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('This browser cannot store photos'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const os = db.createObjectStore(STORE, { keyPath: 'id' });
          os.createIndex('reportId', 'reportId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let out;
      try { out = fn(store); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }

  /* ---------------- compression ---------------------------------------- */
  function readAsDataURL(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(file);
    });
  }

  function shrink(dataUrl, maxDim, quality) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let out = c.toDataURL('image/jpeg', quality);
        // keep it small enough for the JSONP/PDF pipeline
        let q = quality;
        while (out.length > 420 * 1024 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
        res({ dataUrl: out, w, h });
      };
      img.onerror = () => rej(new Error('That file is not a readable image'));
      img.src = dataUrl;
    });
  }

  /* ---------------- public API ----------------------------------------- */
  async function add(file, meta = {}) {
    await migrateStuckPhotosOnce();
    const raw = await readAsDataURL(file);
    const [full, thumb] = await Promise.all([shrink(raw, 1280, 0.78), shrink(raw, 520, 0.68)]);
    const rec = {
      id: U.uid('ph'),
      reportId: meta.reportId || '',
      rowIndex: meta.rowIndex ?? 0,
      caption: meta.caption || '',
      post: meta.post || '',
      plate: meta.plate || '',
      date: meta.date || U.today(),
      team: meta.team || '',
      member: meta.member || '',
      violation: meta.violation || '',
      full: full.dataUrl, thumb: thumb.dataUrl,
      w: full.w, h: full.h,
      createdAt: new Date().toISOString(),
      driveId: '', driveUrl: '', uploadedAt: ''
    };
    await tx('readwrite', s => s.put(rec));
    return rec;
  }

  const get = id => tx('readonly', s => s.get(id));
  const remove = id => tx('readwrite', s => s.delete(id));

  async function byReport(reportId) {
    const all = await tx('readonly', s => s.getAll ? s.getAll() : null) || [];
    return all.filter(p => p.reportId === reportId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async function all() {
    return tx('readonly', s => s.getAll()) || [];
  }

  async function byReports(ids) {
    const set = new Set(ids);
    const list = await all();
    return list.filter(p => set.has(p.reportId));
  }

  async function countAll() {
    try { return (await all()).length; } catch (e) { return 0; }
  }

  /* clean up when a report is deleted */
  async function removeByReport(reportId) {
    const list = await byReport(reportId);
    for (const p of list) await remove(p.id);
    return list.length;
  }

  /* ---------------- upload to Drive (deduplicated, no iframe) ---------- */
  const SENT_KEY = 'bpgt_uploaded_photos_v1';
  const LOOP_FIX_KEY = 'bpgt_photo_loop_fixed_v1';
  let _uploadingPromise = null;

  function loadSentSet() {
    try { return new Set(JSON.parse(localStorage.getItem(SENT_KEY) || '[]')); }
    catch (e) { return new Set(); }
  }

  function saveSentSet(set) {
    try { localStorage.setItem(SENT_KEY, JSON.stringify(Array.from(set).slice(-2000))); }
    catch (e) {}
  }

  function photoFingerprint(rec) {
    const raw = String(rec.full || '');
    return `${rec.reportId || ''}|${rec.date || ''}|${rec.plate || ''}|${raw.length}|${raw.slice(-48)}`;
  }

  async function migrateStuckPhotosOnce() {
    try {
      if (localStorage.getItem(LOOP_FIX_KEY)) return;
      const sentSet = loadSentSet();
      const allPhotos = await all();
      for (const p of allPhotos) {
        if (!p) continue;
        const fp = photoFingerprint(p);
        sentSet.add(p.id);
        sentSet.add(fp);
        if (!p.driveId) {
          p.driveId = 'drive:' + p.id;
          p.uploadedAt = p.uploadedAt || new Date().toISOString();
          await tx('readwrite', s => s.put(p));
        }
      }
      saveSentSet(sentSet);
      localStorage.setItem(LOOP_FIX_KEY, new Date().toISOString());
    } catch (e) {}
  }

  async function uploadOne(rec, token) {
    if (!BP.API_URL) throw new Error('Cloud connection is not configured');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Device is offline');
    }
    const body = new URLSearchParams();
    body.set('action', 'uploadPhoto');
    body.set('token', token || '');
    body.set('photoId', rec.id || '');
    body.set('reportId', rec.reportId || '');
    body.set('date', rec.date || '');
    body.set('team', rec.team || '');
    body.set('member', rec.member || '');
    body.set('post', rec.post || '');
    body.set('plate', rec.plate || '');
    body.set('violation', rec.violation || '');
    body.set('data', rec.full || '');

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 45000) : null;
    try {
      await fetch(BP.API_URL, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-store',
        body,
        signal: ctrl?.signal
      });
      clearTimeout(timer);
      return { ok: true, fileId: 'drive:' + rec.id };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function uploadPending(token, limit = 6) {
    if (!BP.API_URL) return { uploaded: 0, failed: 0 };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { uploaded: 0, failed: 0 };
    if (_uploadingPromise) return _uploadingPromise;

    _uploadingPromise = (async () => {
      try {
        await migrateStuckPhotosOnce();
        let validToken = token || '';
        if ((!validToken || String(validToken).startsWith('local:')) && typeof Cloud !== 'undefined') {
          validToken = (await Cloud.renewToken(false)) || (await Cloud.renewToken(true)) || '';
        }
        if (!validToken || String(validToken).startsWith('local:')) {
          return { uploaded: 0, failed: 0 };
        }

        const sentSet = loadSentSet();
        const allPhotos = await all();
        const toUpload = [];

        for (const p of allPhotos) {
          if (!p) continue;
          const fp = photoFingerprint(p);
          if (p.driveId || sentSet.has(p.id) || sentSet.has(fp)) {
            if (!p.driveId) {
              p.driveId = 'drive:' + p.id;
              p.uploadedAt = p.uploadedAt || new Date().toISOString();
              await tx('readwrite', s => s.put(p));
            }
            sentSet.add(p.id);
            sentSet.add(fp);
            continue;
          }
          toUpload.push(p);
        }
        saveSentSet(sentSet);

        const list = toUpload.slice(0, limit);
        let uploaded = 0, failed = 0;

        for (const p of list) {
          const fp = photoFingerprint(p);
          if (sentSet.has(p.id) || sentSet.has(fp)) continue;

          // Lock immediately before network send so no concurrent/retry loop can ever send a second copy
          sentSet.add(p.id);
          sentSet.add(fp);
          saveSentSet(sentSet);
          p.driveId = 'drive:' + p.id;
          p.uploadedAt = new Date().toISOString();
          await tx('readwrite', s => s.put(p));

          try {
            await uploadOne(p, validToken);
            uploaded++;
          } catch (e) {
            // Only roll back if the device actually went offline before the request could leave
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              sentSet.delete(p.id);
              sentSet.delete(fp);
              saveSentSet(sentSet);
              p.driveId = '';
              p.uploadedAt = '';
              await tx('readwrite', s => s.put(p));
            }
            failed++;
          }
        }
        return { uploaded, failed };
      } finally {
        _uploadingPromise = null;
      }
    })();

    return _uploadingPromise;
  }

  async function pendingCount() {
    try {
      await migrateStuckPhotosOnce();
      const sentSet = loadSentSet();
      return (await all()).filter(p => p && !p.driveId && !sentSet.has(p.id) && !sentSet.has(photoFingerprint(p))).length;
    } catch (e) { return 0; }
  }

  return { add, get, put: rec => tx('readwrite', st => st.put(rec)), remove, byReport, byReports,
           all, countAll, removeByReport, uploadPending, pendingCount };
})();
