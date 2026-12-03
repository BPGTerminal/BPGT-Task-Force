/* =========================================================================
   BPGT TASK FORCE — REPORTING PWA
   config.js — single place for org details, posts, roster and connections
   ========================================================================= */

const BP = {
  APP_NAME: 'BPGT TF Reports',
  APP_VERSION: '1.4.0',

  /* ---------------------------------------------------------------------
     1. ORGANISATION HEADER  (used on screen + on the printable report)
     --------------------------------------------------------------------- */
  org: {
    republic: 'Republic of the Philippines',
    province: 'Province of Palawan',
    municipality: "MUNICIPALITY OF BROOKE'S POINT",
    office: 'OFFICE OF THE MUNICIPAL MAYOR',
    unit: "BROOKE'S POINT GRAND TERMINAL (BPGT) TASK FORCE",
    formTitle: 'DAILY REPORTING FORM',
    reportTitle: 'MONTHLY SUMMARY REPORT',
    googleAccount: 'bpgrandterminal@gmail.com'
  },

  /* ---------------------------------------------------------------------
     2. CONNECTION TO GOOGLE SHEETS (Apps Script Web App)
        Paste the /exec URL you get after deploying Code.gs  (see SETUP.md)
        Leave empty ("") to run in LOCAL / DEMO mode — data stays on the phone.
     --------------------------------------------------------------------- */
  API_URL: '',

  /* Token that Apps Script asks for on write actions (see SETUP.md)      */
  SYNC_INTERVAL_MS: 60 * 1000,

  /* ---------------------------------------------------------------------
     3. REPORTING PERIOD RULE
        A "reporting month" runs 26th of previous month → 25th of this month.
     --------------------------------------------------------------------- */
  PERIOD: { startDay: 26, endDay: 25 },

  /* Day of month the automatic PDF fires (Apps Script trigger)           */
  AUTO_PDF_DAY: 25,

  /* ---------------------------------------------------------------------
     4. TEAMS, POSTS, VIOLATIONS
     --------------------------------------------------------------------- */
  /* Historical team tags (Nov 2026 and earlier). From Dec 2026 the Task Force is unified — see UNIFIED_FROM_MONTH. */
  TEAMS: ['Alpha', 'Zulu'],

  POSTS: [
    'PTT', 'BERNAS', 'MANGGA', 'ROTUNDA', 'ATE DONG',
    'ST PETER', 'SPPH', 'EC', 'BULIGAY', 'BR', 'OTHERS'
  ],

  /* Quick-pick chips for the FIELD NEEDS field (free text is allowed).
     Enforcers are deployed under scorching sun / torrential rain, so these
     cover the most common on-duty needs. The Team Leader / Supervisor /
     Administrator see these in the report and in the monthly summary. */
  NEEDS_QUICK_PICKS: [
    'Rain gear / umbrella',
    'Drinking water',
    'Hat / sun protection',
    'Shade / tent',
    'Radio / load / battery',
    'First aid / medicine',
    'Flashlight',
    'Gloves / boots',
    'Rest area / chair',
    'Traffic cones / signage'
  ],

  /* Quick-pick list for the VIOLATION field (free text is allowed)       */
  VIOLATIONS: [
    'Illegal parking',
    'Obstruction',
    'Reckless driving',
    'Overloading',
    'Trip-cutting / Colorum',
    'No / expired franchise',
    'No helmet (tricycle)',
    'Uncouth behavior',
    'Smoking in terminal',
    'Vending in prohibited area'
  ],

  /* ---------------------------------------------------------------------
     5. SIGNATORIES (bottom of the monthly summary)
        Members of the team + the three standing officials.
     --------------------------------------------------------------------- */
  officials: [
    { name: 'DANNY BACALLA',   role: 'Prepared by Team Leader' },
    { name: 'JOSHIEL D BELEN', role: 'Noted by BPGT Supervisor' },
    { name: 'JOEY S HEREDERO', role: 'Noted by Terminal Administrator' }
  ],

  /* ---------------------------------------------------------------------
     6. ROSTER + DEFAULT ACCOUNTS
        role:  member | leader | supervisor | admin
        Every account starts with PIN 1234 — change it on first login.
        (In CLOUD mode the roster lives in the Users sheet; this list is
         only used to seed the sheet / to run the offline demo.)
     --------------------------------------------------------------------- */
  DEFAULT_PIN: '1234',

  /* Former / placeholder accounts removed from active roster:
     - Raymund Montemor (u-montemor): passed away 28 Nov 2026 (kept in November 2026 historical reports only)
     - Juan Dela Cruz (u-delacruz): placeholder account removed */
  REMOVED_USER_IDS: ['u-montemor', 'u-delacruz'],
  REMOVED_USERNAMES: ['montemor', 'delacruz'],

  /* Unified Task Force (no Alpha/Zulu split) from December 2026 onwards */
  UNIFIED_FROM_MONTH: '2026-12',

  /* Individual standing weekly duty schedule (0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat):
     - Everyone is on duty on Mondays (1) and Tuesdays (2)
     - Danny Bacalla (TL): Mon, Tue, Wed, Sat, Sun
     - Mike Vincent Macatubal: Mon, Tue, Wed, Thu, Sun
     - Marlon Aliones & Bernard Quitain: Mon, Tue, Wed, Thu, Fri
     - Mark Anthony Gado: Mon, Tue, Wed, Fri, Sun
     - Angelo Tiang: Mon, Tue, Thu, Sat, Sun
     - Angelito Guintangan: Mon, Tue, Fri, Sat, Sun */
  DUTY_SCHEDULE: {
    'bacalla':    { days: [1, 2, 3, 6, 0], short: 'Mon–Wed, Sat–Sun',      full: 'Monday, Tuesday, Wednesday, Saturday & Sunday' },
    'macatubal':  { days: [1, 2, 3, 4, 0], short: 'Mon–Thu, Sun',          full: 'Monday, Tuesday, Wednesday, Thursday & Sunday' },
    'aliones':    { days: [1, 2, 3, 4, 5], short: 'Mon–Fri',               full: 'Monday, Tuesday, Wednesday, Thursday & Friday' },
    'quitain':    { days: [1, 2, 3, 4, 5], short: 'Mon–Fri',               full: 'Monday, Tuesday, Wednesday, Thursday & Friday' },
    'gado':       { days: [1, 2, 3, 5, 0], short: 'Mon–Wed, Fri, Sun',     full: 'Monday, Tuesday, Wednesday, Friday & Sunday' },
    'tiang':      { days: [1, 2, 4, 6, 0], short: 'Mon–Tue, Thu, Sat–Sun', full: 'Monday, Tuesday, Thursday, Saturday & Sunday' },
    'guintangan': { days: [1, 2, 5, 6, 0], short: 'Mon–Tue, Fri–Sun',      full: 'Monday, Tuesday, Friday, Saturday & Sunday' }
  },

  /* team = historical tag for Nov 2026 reports; from Dec 2026 all members are one unified Task Force (duty is per-person, see DUTY_SCHEDULE). */
  users: [
    { id: 'u-tiang',       username: 'tiang',       name: 'Angelo Tiang',          role: 'member',     team: 'Alpha', position: 'Para-traffic Enforcer' },
    { id: 'u-macatubal',   username: 'macatubal',   name: 'Mike Vincent Macatubal',role: 'member',     team: 'Alpha', position: 'Para-traffic Enforcer' },
    { id: 'u-aliones',     username: 'aliones',     name: 'Marlon Aliones',        role: 'member',     team: 'Alpha', position: 'Para-traffic Enforcer' },

    { id: 'u-gado',        username: 'gado',        name: 'Mark Anthony Gado',     role: 'member',     team: 'Zulu',  position: 'Para-traffic Enforcer' },
    { id: 'u-quitain',     username: 'quitain',     name: 'Bernard Quitain',       role: 'member',     team: 'Zulu',  position: 'Para-traffic Enforcer' },
    { id: 'u-guintangan',  username: 'guintangan',  name: 'Angelito Guintangan',   role: 'member',     team: 'Zulu',  position: 'Para-traffic Enforcer' },

    { id: 'u-bacalla',     username: 'bacalla',     name: 'Danny Bacalla',         role: 'leader',     team: 'BOTH',  position: 'Team Leader' },
    { id: 'u-belen',       username: 'belen',       name: 'Joshiel D Belen',       role: 'supervisor', team: 'BOTH',  position: 'BPGT Supervisor' },
    { id: 'u-heredero',    username: 'heredero',    name: 'Joey S Heredero',       role: 'admin',      team: 'BOTH',  position: 'Terminal Administrator' }
  ],

  ROLES: {
    member:     { label: 'Task Force Member',    short: 'Member' },
    leader:     { label: 'Team Leader',          short: 'Leader' },
    supervisor: { label: 'BPGT Supervisor',      short: 'Supervisor' },
    admin:      { label: 'Terminal Administrator', short: 'Admin' }
  },

  STATUS: {
    draft:     { label: 'Draft',           cls: 'st-draft' },
    submitted: { label: 'Submitted',       cls: 'st-submitted' },
    reviewed:  { label: 'Verified',        cls: 'st-reviewed' },
    approved:  { label: 'Approved',        cls: 'st-approved' },
    returned:  { label: 'Returned',        cls: 'st-returned' }
  }
};

/* Tally fields used on page 2 of the form ------------------------------- */
BP.TALLY_FIELDS = [
  { key: 'vehicles',   label: 'Vehicles Monitored',     short: 'Vehicles' },
  { key: 'passengers', label: 'Passengers Assisted',    short: 'Passengers' },
  { key: 'arkabala',   label: 'Arkabala Checked',       short: 'Arkabala' },
  { key: 'violations', label: 'Violations Noted',       short: 'Violations' },
  { key: 'incidents',  label: 'Incidents/SOS',          short: 'Incidents' },
  { key: 'tickets',    label: 'Citation Tickets Issued',short: 'Tickets' }
];

/* Which screens each role can open -------------------------------------- */
BP.NAV = {
  member:     ['dashboard', 'encode', 'warnings', 'notices', 'duty', 'reports', 'monthly'],
  leader:     ['dashboard', 'monitoring', 'warnings', 'notices', 'duty', 'reports', 'monthly'],
  supervisor: ['dashboard', 'monitoring', 'warnings', 'notices', 'duty', 'reports', 'monthly', 'users'],
  admin:      ['dashboard', 'monitoring', 'warnings', 'notices', 'duty', 'reports', 'monthly', 'users', 'settings']
};

/* ---------------------------------------------------------------------- */
/* 7. DUTY SCHEDULE & LEAVE                                               */
/* ---------------------------------------------------------------------- */
BP.SHIFTS = [
  { key: 'AM',    label: 'AM shift',    time: '6:00 AM – 2:00 PM' },
  { key: 'PM',    label: 'PM shift',    time: '2:00 PM – 10:00 PM' },
  { key: 'NIGHT', label: 'Night shift', time: '10:00 PM – 6:00 AM' },
  { key: 'WHOLE', label: 'Whole day',   time: '6:00 AM – 10:00 PM' }
];

BP.LEAVE_TYPES = [
  'Vacation leave', 'Sick leave', 'Emergency leave',
  'Personal pass', 'Unauthorized absence', 'Detail / Special assignment'
];

BP.LEAVE_STATUS = {
  pending:  { label: 'Pending',  cls: 'st-submitted' },
  approved: { label: 'Approved', cls: 'st-approved' },
  declined: { label: 'Declined', cls: 'st-returned' }
};

/* ---------------------------------------------------------------------- */
/* 8. ANNOUNCEMENTS / DIRECTIVES                                          */
/* ---------------------------------------------------------------------- */
BP.NOTICE_AUDIENCE = {
  ALL:     'Everyone',
  Alpha:   'Alpha Team',
  Zulu:    'Zulu Team',
  OFFICIALS: 'Officials only (TL, Supervisor, Administrator)'
};

BP.NOTICE_PRIORITY = {
  normal: { label: 'Routine', cls: 'badge' },
  urgent: { label: 'Urgent directive', cls: 'badge danger' }
};
