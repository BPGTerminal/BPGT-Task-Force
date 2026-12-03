/* =========================================================================
   report.js — monthly summary: aggregation + printable/PDF document
   -------------------------------------------------------------------------
   The layout mirrors the official BPGT TF Daily Reporting Form (page 1 duty
   activity log + page 2 summary, incidents, photo documentation & signatories)
   consolidated for a whole reporting period: 26th of the preceding month →
   25th of the current month.
   Only <table> based markup is used so the very same HTML renders correctly
   in Chrome/Android "Save as PDF" AND in Apps Script's HTML→PDF converter.
   ========================================================================= */

const Monthly = (() => {

  /* Period that CLOSES in the given calendar month (1-12) ---------------- */
  function periodByMonth(year, month) {
    const from = new Date(year, month - 2, BP.PERIOD.startDay);
    const to = new Date(year, month - 1, BP.PERIOD.endDay);
    return {
      from: U.iso(from), to: U.iso(to),
      label: `${from.getDate()} ${U.MON3[from.getMonth()]} ${from.getFullYear()} – ${to.getDate()} ${U.MON3[to.getMonth()]} ${to.getFullYear()}`,
      name: `${U.MONTHS[to.getMonth()]} ${to.getFullYear()}`,
      monthKey: `${year}-${U.pad(month)}`
    };
  }

  const currentPeriod = () => U.periodFor(U.today());

  /* Last 18 periods, newest first (for the picker) ----------------------- */
  function periodOptions(n = 18) {
    const t = new Date();
    const out = [];
    for (let i = 0; i < n; i++) {
      const d = new Date(t.getFullYear(), t.getMonth() - i, 1);
      out.push(periodByMonth(d.getFullYear(), d.getMonth() + 1));
    }
    return out;
  }

  const MONTHKEY_NAMES = k => {
    const [y, m] = k.split('-').map(Number);
    return periodByMonth(y, m);
  };

  function resolveCanonicalTeam(memberName, usernameOrReportId, fallbackTeam) {
    const mLow = String(memberName || '').toLowerCase().trim();
    const rLow = String(usernameOrReportId || '').toLowerCase().trim();
    if (typeof BP !== 'undefined' && Array.isArray(BP.users)) {
      for (const u of BP.users) {
        if (!u || !u.team || u.team === 'BOTH') continue;
        if (mLow && String(u.name || '').toLowerCase().trim() === mLow) return u.team;
        if (u.username && (rLow === String(u.username).toLowerCase() || rLow.endsWith('-' + String(u.username).toLowerCase()))) {
          return u.team;
        }
      }
    }
    if (mLow.includes('montemor') || mLow.includes('aliones') || mLow.includes('macatubal') || mLow.includes('tiang')) return 'Alpha';
    if (mLow.includes('gado') || mLow.includes('quitain') || mLow.includes('guintangan') || mLow.includes('dela cruz')) return 'Zulu';
    if (rLow.endsWith('-montemor') || rLow.endsWith('-aliones') || rLow.endsWith('-macatubal') || rLow.endsWith('-tiang')) return 'Alpha';
    if (rLow.endsWith('-gado') || rLow.endsWith('-quitain') || rLow.endsWith('-guintangan') || rLow.endsWith('-delacruz')) return 'Zulu';
    return fallbackTeam || 'Alpha';
  }

  function isUnifiedPeriod(period) {
    const mk = String(period?.monthKey || '');
    return !mk || mk >= ((typeof BP !== 'undefined' && BP.UNIFIED_FROM_MONTH) || '2026-12');
  }

  /* ==================================================================
     AGGREGATION
     ================================================================== */
  function aggregate(team, period) {
    const unified = isUnifiedPeriod(period);
    const effTeam = unified ? 'ALL' : (team || 'ALL');
    const allInPeriod = API.query({ from: period.from, to: period.to, team: 'ALL' }).map(r => ({
      ...r,
      team: resolveCanonicalTeam(r.memberName, r.memberUsername || r.id, r.team)
    }));
    const matchingTeam = allInPeriod.filter(r => !effTeam || effTeam === 'ALL' ? true : r.team === effTeam);
    const included = matchingTeam.filter(r => !['draft', 'returned'].includes(r.status));

    // duty activity log rows
    const rows = [];
    const seenRowKeys = new Set();
    included.forEach(r => {
      (r.rows || []).forEach(x => {
        if (!x.time && !x.violation && !x.plate && !x.remarks) return;   // ignore blank rows
        const postVal = x.post === 'OTHERS' && x.postOther ? x.postOther : (x.post || '');
        const plateVal = (x.plate || '').trim();
        const vioVal = (x.violation || '').trim();
        const key = `${r.date}|${String(r.memberName || '').toLowerCase()}|${plateVal.toUpperCase()}|${postVal.toUpperCase()}|${vioVal.toUpperCase()}`;
        seenRowKeys.add(key);
        rows.push({
          date: r.date,
          time: x.time || '',
          post: postVal,
          violation: vioVal,
          plate: plateVal,
          driver: x.driver || '',
          ct: x.ct || '',
          remarks: x.remarks || '',
          member: r.memberName,
          team: r.team,
          needs: r.needs || ''
        });
      });
    });

    // Include photo-documented apprehensions when a report recorded plate/violation on the photo attachment
    if (typeof Photos !== 'undefined' && typeof Photos.seedPhotosSync === 'function') {
      const seedPhotos = Photos.seedPhotosSync();
      for (const sp of seedPhotos) {
        const spTeam = resolveCanonicalTeam(sp.member || sp.memberName, sp.reportId, sp.team);
        if (effTeam && effTeam !== 'ALL' && spTeam !== effTeam) continue;
        if (!sp.date || sp.date < period.from || sp.date > period.to) continue;
        const plateVal = (sp.plate || '').trim();
        const postVal = (sp.post || '').trim();
        const vioVal = (sp.violation || '').trim();
        if (!plateVal && (!vioVal || /field monitoring|terminal operations/i.test(vioVal))) continue;
        const memName = sp.member || sp.memberName || '';
        const key = `${sp.date}|${memName.toLowerCase()}|${plateVal.toUpperCase()}|${postVal.toUpperCase()}|${vioVal.toUpperCase()}`;
        if (seenRowKeys.has(key)) continue;
        const alreadyHasPlate = plateVal && rows.some(
          x => x.date === sp.date && String(x.plate || '').toUpperCase() === plateVal.toUpperCase()
        );
        if (alreadyHasPlate) continue;
        seenRowKeys.add(key);
        rows.push({
          date: sp.date,
          time: '',
          post: postVal,
          violation: vioVal,
          plate: plateVal,
          driver: '',
          ct: '',
          remarks: 'Photo-documented apprehension',
          member: memName,
          team: spTeam
        });
      }
    }

    rows.sort((a, b) => (a.date + (a.time || '23:59')).localeCompare(b.date + (b.time || '23:59')));

    // summary counters
    const totals = {};
    BP.TALLY_FIELDS.forEach(f => {
      totals[f.key] = U.sum(included, r => U.num(r.tally?.[f.key]));
    });
    // fall back to auto-counts when nobody keyed the tallies
    if (!totals.violations) totals.violations = rows.filter(x => x.violation).length;
    if (!totals.tickets) totals.tickets = rows.filter(x => x.ct).length;

    // incidents / concerns / recommendations
    const narrative = [];
    U.sortBy(included, r => r.date).forEach(r => {
      if (r.narrative && r.narrative.trim()) {
        narrative.push({ date: r.date, member: r.memberName, team: r.team, text: r.narrative.trim() });
      }
    });

    // field needs / requests (sun / rain gear, water, shade, etc.)
    const needs = [];
    U.sortBy(included, r => r.date).forEach(r => {
      if (r.needs && r.needs.trim()) {
        needs.push({ date: r.date, member: r.memberName, team: r.team, text: r.needs.trim() });
      }
    });

    // keep the official roster order (same order as the signature blocks of the form)
    const rosterOrder = id => {
      const i = BP.users.findIndex(x => x.id === id);
      return i === -1 ? 999 : i;
    };
    const members = API.users()
      .filter(u => u.role === 'member' && (effTeam === 'ALL' || u.team === effTeam))
      .sort((a, b) => rosterOrder(a.id) - rosterOrder(b.id));

    const perMember = members.map(m => {
      const mine = included.filter(r => r.memberId === m.id || String(r.memberName || '').toLowerCase() === String(m.name || '').toLowerCase());
      const myPhotoRows = rows.filter(x => String(x.member || '').toLowerCase() === String(m.name || '').toLowerCase());
      return {
        ...m,
        days: new Set([...mine.map(r => r.date), ...myPhotoRows.map(x => x.date)]).size,
        entries: Math.max(
          myPhotoRows.length,
          U.sum(mine, r => (r.rows || []).filter(x => x.violation || x.plate || x.remarks).length)
        ),
        totals: BP.TALLY_FIELDS.reduce((o, f) => (o[f.key] = U.sum(mine, r => U.num(r.tally?.[f.key])), o), {})
      };
    });

    return {
      team: effTeam, period, unified,
      included: U.sortBy(included, r => r.date),
      excludedCount: matchingTeam.filter(r => ['draft', 'returned'].includes(r.status)).length,
      rows, totals, narrative, needs, members, perMember,
      submissions: included.length,
      activeDays: new Set([...included.map(r => r.date), ...rows.map(x => x.date)]).size
    };
  }

  /* ==================================================================
     PRINTABLE DOCUMENT
     ================================================================== */
  const dshort = s => {
    if (!s) return '—';
    const d = U.parseISO(s);
    return `${d.getDate()} ${U.MON3[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`;
  };

  function photoSection(photos, teamName = '', showTeamBadge = false) {
    if (!photos || !photos.length) return '';
    const cell = (p, idx) => `<td class="ph">
        <div class="phbox"><img src="${p.thumb || p.full || p.dataUrl}" alt="Photo ${idx + 1}"></div>
        <div class="phcap">
          <div class="phtop">
            <span><b>#${idx + 1} · ${U.esc(dshort(p.date))}</b> · <b>${U.esc(p.post || '—')}</b></span>
            ${(showTeamBadge && p.team) ? `<span class="phteam phteam-${U.esc(String(p.team).toLowerCase())}">${U.esc(String(p.team).toUpperCase())}</span>` : ''}
          </div>
          <div>${p.plate ? `Plate: <b>${U.esc(p.plate)}</b> · ` : ''}<span class="phvio">${U.esc(p.violation || 'Field Documentation')}</span></div>
          ${(p.member || p.memberName) ? `<div class="phmem">Enforcer: ${U.esc(p.member || p.memberName)}</div>` : ''}
        </div>
      </td>`;
    const rows = [];
    for (let i = 0; i < photos.length; i += 3) {
      const slice = photos.slice(i, i + 3);
      const cells = slice.map((p, k) => cell(p, i + k));
      while (cells.length < 3) cells.push('<td class="ph empty"></td>');
      rows.push(`<tr class="phrow">${cells.join('')}</tr>`);
    }
    return `
      <div class="sect" style="margin-top:10px">PHOTO DOCUMENTATION <span style="font-weight:normal;font-size:8pt">(${photos.length} field photo${photos.length === 1 ? '' : 's'}${teamName ? ' — ' + teamName : ''})</span></div>
      <table class="phgrid"><tbody>${rows.join('')}</tbody></table>`;
  }

  function buildHTML(data, logos = {}, photos = []) {
    const o = BP.org;
    const unified = isUnifiedPeriod(data.period);
    const teamName = unified
      ? 'BPGT TASK FORCE'
      : (data.team === 'ALL' ? 'ALPHA &amp; ZULU' : (String(data.team || '').toUpperCase() + ' TEAM'));
    const logoSrc = logos.logo || 'bpgt-logo-128.png';
    const shieldSrc = logos.shield || 'tf-shield-256.png';

    const rowsHTML = data.rows.length
      ? data.rows.map(r => `<tr>
          <td class="c nowrap">${U.esc(dshort(r.date))}</td>
          <td class="c">${U.esc(r.time || '—')}</td>
          <td class="c">${U.esc(r.post || '—')}</td>
          <td>${U.esc(r.violation || '—')}</td>
          <td class="c"><b>${U.esc(r.plate || '—')}</b></td>
          <td>${U.esc(r.driver || '—')}</td>
          <td class="c">${U.esc(r.ct || '—')}</td>
          <td>${U.esc(r.remarks || '')}</td>
        </tr>`).join('')
      : `<tr><td colspan="8" class="empty">No apprehension / activity entries were recorded for this period.</td></tr>`;

    const narrHTML = data.narrative.length
      ? data.narrative.map(n => `<div class="nar"><b>${U.esc(dshort(n.date))} — ${U.esc(n.member)}${(!unified && n.team) ? ' (' + U.esc(n.team) + ')' : ''}:</b> ${U.esc(n.text)}</div>`).join('')
      : `<div class="nar muted">—</div>`;

    const needsHTML = (data.needs && data.needs.length)
      ? data.needs.map(n => `<div class="nar"><b>${U.esc(dshort(n.date))} — ${U.esc(n.member)}${(!unified && n.team) ? ' (' + U.esc(n.team) + ')' : ''}:</b> ${U.esc(n.text)}</div>`).join('')
      : '';

    const cell = key => U.nf(data.totals[key] ?? 0);

    const summaryHTML = `
      <table class="sum">
        <tr>
          <td class="lbl">Vehicles Monitored:</td><td class="val">${cell('vehicles')}</td>
          <td class="lbl">Passengers Assisted:</td><td class="val">${cell('passengers')}</td>
          <td class="lbl">Arkabala Checked:</td><td class="val">${cell('arkabala')}</td>
        </tr>
        <tr>
          <td class="lbl">Violations Noted:</td><td class="val">${cell('violations')}</td>
          <td class="lbl">Incidents/SOS:</td><td class="val">${cell('incidents')}</td>
          <td class="lbl">Citation Tickets Issued:</td><td class="val">${cell('tickets')}</td>
        </tr>
      </table>`;

    const sigCell = (m, colPct = 25) => `<td class="sig" style="width:${colPct.toFixed(2)}%"><div class="sigline"></div>
        <div class="signame">${U.esc(m.name.toUpperCase())}</div>
        <div class="sigrole">${U.esc(m.position || 'Para-traffic Enforcer')}${(!unified && m.team && m.team !== 'BOTH') ? ' (' + U.esc(m.team) + ')' : ''}</div></td>`;

    const memberRows = [];
    const allMembers = data.members.length ? data.members : [];
    const rowGroups = [];
    const chunkSize = (allMembers.length === 6) ? 3 : 4;
    for (let i = 0; i < allMembers.length; i += chunkSize) rowGroups.push(allMembers.slice(i, i + chunkSize));
    rowGroups.forEach((grp, idx) => {
      const colPct = grp.length ? (100 / grp.length) : 100;
      memberRows.push(`<table class="sigs" style="margin-top:${idx === 0 ? 0 : 18}px"><tr>${grp.map(m => sigCell(m, colPct)).join('')}</tr></table>`);
    });
    const memberSigs = memberRows.join('') || `<table class="sigs"><tr>${sigCell({ name: '—', position: '' }, 100)}</tr></table>`;

    const officialSigs = BP.officials.map(p => `<td class="sig"><div class="sigline"></div>
        <div class="signame">${U.esc(p.name)}</div>
        <div class="sigrole">${U.esc(p.role)}</div></td>`).join('');

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>BPGT TF Monthly Summary — ${U.esc(data.period.name)} — ${teamName}</title>
<style>
  @page { size: A4 portrait; margin: 10mm 9mm 12mm 9mm; }
  * { box-sizing: border-box; }
  body { font-family: "Times New Roman", Times, Georgia, serif; margin: 0; color: #111; font-size: 9pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .navy { color: #0d2159; }
  table { border-collapse: collapse; width: 100%; }

  /* ---------- letterhead ---------- */
  .head td { vertical-align: middle; }
  .head .l { width: 84px; text-align: left; }
  .head .r { width: 84px; text-align: right; }
  .head img { width: 60px; height: 60px; object-fit: contain; }
  .head .mid { text-align: center; line-height: 1.28; }
  .head .mid .r1, .head .mid .r2 { font-size: 9pt; }
  .head .mid .muni { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 12.5pt; letter-spacing: .2px; }
  .head .mid .unit { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 11pt; color: #0d2159; }
  .head .mid .form { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 10pt; letter-spacing: 1px; }
  .rule { border-top: 2px solid #0d2159; border-bottom: 1px solid #0d2159; height: 3px; margin: 4px 0 8px; }

  /* ---------- meta rows ---------- */
  .meta { margin-bottom: 8px; font-size: 9pt; }
  .meta td { border: 1px solid #333; padding: 3px 6px; }
  .meta .k { background: #dbe3f0; font-weight: bold; width: 15%; }
  .meta .v { width: 35%; }
  .chk { font-family: Arial, Helvetica, sans-serif; }
  .box { display: inline-block; width: 9px; height: 9px; border: 1px solid #333; margin: 0 3px 0 8px; text-align: center; line-height: 8px; font-size: 8pt; vertical-align: -1px; }

  /* ---------- section titles ---------- */
  .sect { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 9.5pt; color: #0d2159;
          border-bottom: 1px solid #0d2159; padding-bottom: 1px; margin: 6px 0 3px; letter-spacing: .4px; }

  /* ---------- duty log ---------- */
  .log th { background: #17356f; color: #fff; font-family: Arial, Helvetica, sans-serif; font-size: 7.4pt;
            border: 1px solid #17356f; padding: 3px 2px; letter-spacing: .2px; }
  .log td { border: 1px solid #666; padding: 2px 3px; font-size: 8pt; height: 12px; }
  .log tr:nth-child(even) td { background: #f6f8fc; }
  .log .c { text-align: center; }
  .log .nowrap { white-space: nowrap; }
  .log .empty { text-align: center; font-style: italic; color: #666; padding: 14px 0; }
  thead { display: table-header-group; }

  /* ---------- summary ---------- */
  .sum-block { page-break-inside: avoid; break-inside: avoid; }
  .sum { margin-top: 2px; }
  .sum td { border: 1px solid #333; padding: 3px 6px; font-size: 8.6pt; }
  .sum .lbl { background: #dbe3f0; font-weight: bold; width: 20%; }
  .sum .val { width: 13.3%; text-align: right; font-weight: bold; }

  /* ---------- narrative ---------- */
  .narbox { border: 1px solid #333; min-height: 30px; padding: 4px 8px; font-size: 8.6pt; }
  .narbox .nar { margin-bottom: 5px; text-align: justify; }
  .muted { color: #777; }

  /* ---------- signatures ---------- */
  .sigs { margin-top: 8px; page-break-inside: avoid; break-inside: avoid; }
  .sigs td.sig { text-align: center; padding: 0 8px; vertical-align: bottom; width: 25%; }
  .sigline { border-bottom: 1px solid #000; margin: 0 4px 2px; height: 12px; }
  .signame { font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 8.4pt; }
  .sigrole { font-size: 8pt; }
  .sigs.official td.sig { width: 33.33%; }
  .pagebreak { page-break-before: always; }
  .foot { margin-top: 4px; border-top: 1px solid #999; padding-top: 2px; font-size: 7pt; color: #555;
          font-family: Arial, Helvetica, sans-serif; display: flex; justify-content: space-between; }
  .sigblock { page-break-inside: avoid; break-inside: avoid; }
  .phgrid { margin-top: 4px; }
  .phgrid tr.phrow { page-break-inside: avoid; break-inside: avoid; }
  .phgrid td.ph { border: 1px solid #999; padding: 4px; width: 33.33%; vertical-align: top; background: #fff; page-break-inside: avoid; break-inside: avoid; }
  .phgrid td.ph.empty { border: 1px dashed #ccc; background: transparent; }
  .phbox { width: 100%; height: 92px; background: #0f172a; overflow: hidden; border-radius: 2px; }
  .phbox img { width: 100%; height: 92px; object-fit: contain; display: block; margin: 0 auto; }
  .phcap { font-family: Arial, Helvetica, sans-serif; font-size: 7.4pt; margin-top: 4px; line-height: 1.3; color: #111; }
  .phtop { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 2px; }
  .phteam { display: inline-block; padding: 0.5px 4px; border-radius: 2px; font-size: 6.5pt; font-weight: bold; letter-spacing: .3px; }
  .phteam-alpha { background: #dbeafe; color: #1e3a8a; }
  .phteam-zulu { background: #fef3c7; color: #92400e; }
  .phvio { color: #8f2318; font-weight: bold; }
  .phmem { color: #444; margin-top: 1px; }
</style></head>
<body>

  <table class="head">
    <tr>
      <td class="l"><img src="${logoSrc}" alt="BPGT"></td>
      <td class="mid">
        <div class="r1">${o.republic}</div>
        <div class="r2">${o.province}</div>
        <div class="muni navy">${o.municipality}</div>
        <div class="r2">${o.office}</div>
        <div class="unit">${o.unit}</div>
        <div class="form">${o.reportTitle}</div>
        <div class="r2" style="font-size:8pt;letter-spacing:.3px">(Consolidated ${o.formTitle})</div>
      </td>
      <td class="r"><img src="${shieldSrc}" alt="TF"></td>
    </tr>
  </table>
  <div class="rule"></div>

  <table class="meta">
    <tr>
      <td class="k">Reporting Month</td>
      <td class="v"><b>${U.esc(data.period.name)}</b></td>
      <td class="k">Covered Period</td>
      <td class="v">${U.esc(data.period.label)}</td>
    </tr>
    <tr>
      <td class="k">${unified ? 'Task Force' : 'Team'}</td>
      <td class="v chk" colspan="3">
        ${unified
          ? '<b>BPGT Task Force</b>'
          : `<span class="box">${data.team === 'Alpha' || data.team === 'ALL' ? '&#10003;' : ''}</span>Alpha
             <span class="box">${data.team === 'Zulu' || data.team === 'ALL' ? '&#10003;' : ''}</span>Zulu`}
        &nbsp;&nbsp;|&nbsp;&nbsp; Submissions: <b>${data.submissions}</b>
        &nbsp;&nbsp;|&nbsp;&nbsp; Duty days covered: <b>${data.activeDays}</b>
        &nbsp;&nbsp;|&nbsp;&nbsp; Log entries: <b>${data.rows.length}</b>
        &nbsp;&nbsp;|&nbsp;&nbsp; Photos: <b>${photos.length}</b>
      </td>
    </tr>
  </table>

  <div class="sect">DUTY ACTIVITY LOG</div>
  <table class="log">
    <thead><tr>
      <th style="width:9%">DATE</th><th style="width:7%">TIME</th><th style="width:10%">POST</th>
      <th style="width:17%">VIOLATION</th><th style="width:10%">PLATE NUMBER</th>
      <th style="width:15%">DRIVER</th><th style="width:10%">CT NUMBER</th><th>BPGT TF REMARKS</th>
    </tr></thead>
    <tbody>${rowsHTML}</tbody>
  </table>

  <div class="sum-block">
    <div class="sect">SUMMARY</div>
    ${summaryHTML}

    <div class="sect">INCIDENTS / CONCERNS / RECOMMENDATIONS</div>
    <div class="narbox">${narrHTML}</div>
    ${needsHTML ? `<div class="sect">FIELD NEEDS / REQUESTS</div><div class="narbox">${needsHTML}</div>` : ''}
  </div>

  ${photoSection(photos, teamName, !unified)}

  <div class="sigblock">
    <div class="sect" style="margin-top:18px">CONFORME / SIGNATORIES</div>
    ${memberSigs}
    <table class="sigs official" style="margin-top:22px"><tr>${officialSigs}</tr></table>
  </div>

  <div class="foot">
    <span>&copy; Brooke's Point Grand Terminal 2026 — ${o.reportTitle} (${U.esc(data.period.name)}, ${U.esc(data.period.label)})</span>
    <span>v${BP.APP_VERSION} · Generated ${U.esc(new Date().toLocaleString('en-PH'))}</span>
  </div>
</body></html>`;
  }

  /* ---------- CSV export (for the sheet / offline backup) -------------- */
  function toCSV(data) {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['DATE', 'TIME', 'POST', 'VIOLATION', 'PLATE NUMBER', 'DRIVER', 'CT NUMBER', 'BPGT TF REMARKS', 'MEMBER', 'TEAM', 'FIELD NEEDS'];
    const lines = [head.map(q).join(',')];
    data.rows.forEach(r => lines.push([r.date, r.time, r.post, r.violation, r.plate, r.driver, r.ct, r.remarks, r.member, r.team, r.needs || ''].map(q).join(',')));
    lines.push('');
    BP.TALLY_FIELDS.forEach(f => lines.push([q(f.label), q(data.totals[f.key])].join(',')));
    return lines.join('\r\n');
  }

  return { periodByMonth, currentPeriod, periodOptions, MONTHKEY_NAMES, aggregate, buildHTML, toCSV, dshort };
})();
