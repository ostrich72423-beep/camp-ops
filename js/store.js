/* 資料層：全部存在 localStorage，測試版不接後端 */

const STORAGE_KEY = 'campOpsData_v2';

/* 安全儲存層：部分瀏覽器（尤其 Safari 直接開啟本機檔案時）會封鎖 localStorage，
   碰到時自動退回「記憶體模式」——功能照常，只是關閉頁面後資料不保留 */
const safeStorage = (function () {
  try {
    const k = '__campops_test__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return { mode: 'local', get: key => window.localStorage.getItem(key), set: (key, v) => window.localStorage.setItem(key, v), remove: key => window.localStorage.removeItem(key) };
  } catch (e) {
    const mem = {};
    return { mode: 'memory', get: key => (key in mem ? mem[key] : null), set: (key, v) => { mem[key] = v; }, remove: key => { delete mem[key]; } };
  }
})();

function uid(prefix) {
  return prefix + '_' + Math.random().toString(36).slice(2, 9);
}

function seedData() {
  const dayIds = ['day1', 'day2', 'day3', 'day4', 'day5'];
  const campDays = dayIds.map((id, i) => ({ id, index: i + 1, label: 'Day' + (i + 1) }));

  const departments = [
    { id: 'd_admin', name: '總務部門', subDepts: [
      { id: 'sd_admin_1', name: '行政報到' }, { id: 'sd_admin_2', name: '財務' },
      { id: 'sd_admin_3', name: '物資採購' }, { id: 'sd_admin_4', name: '文書紀錄' }
    ]},
    { id: 'd_program', name: '節目部門', subDepts: [
      { id: 'sd_program_1', name: '流程控管' }, { id: 'sd_program_2', name: '遊戲設計' },
      { id: 'sd_program_3', name: '道具美宣' }, { id: 'sd_program_4', name: '晚會企劃' }
    ]},
    { id: 'd_life', name: '生活輔導部門', subDepts: [
      { id: 'sd_life_1', name: '小隊輔導' }, { id: 'sd_life_2', name: '寢室生輔' }, { id: 'sd_life_3', name: '特殊需求關懷' }
    ]},
    { id: 'd_worship', name: '敬拜部門', subDepts: [
      { id: 'sd_worship_1', name: '敬拜團' }, { id: 'sd_worship_2', name: '主領/司會' }
    ]},
    { id: 'd_devotion', name: '靈修部門', subDepts: [
      { id: 'sd_worship_3', name: '禱告祭壇' }
    ]},
    { id: 'd_teach', name: '教學/信息部門', subDepts: [
      { id: 'sd_teach_1', name: '講員協助' }, { id: 'sd_teach_2', name: '分組討論帶領' }, { id: 'sd_teach_3', name: '教材製作' }
    ]},
    { id: 'd_med', name: '醫護部門', subDepts: [
      { id: 'sd_med_1', name: '駐點醫護' }, { id: 'sd_med_2', name: '巡診' }
    ]},
    { id: 'd_tech', name: '器材/場佈部門', subDepts: [
      { id: 'sd_tech_3', name: '場地佈置' }, { id: 'sd_tech_4', name: '器材維護' }
    ]},
    { id: 'd_av', name: '影音部門', subDepts: [
      { id: 'sd_tech_1', name: '燈光音控' }, { id: 'sd_tech_2', name: '直播攝影' }
    ]},
    { id: 'd_meal', name: '膳食部門', subDepts: [
      { id: 'sd_meal_1', name: '採買' }, { id: 'sd_meal_2', name: '備餐' }, { id: 'sd_meal_3', name: '餐後清潔' }
    ]},
    { id: 'd_safe', name: '安全/糾察/交通部門', subDepts: [
      { id: 'sd_safe_1', name: '園區安全' }, { id: 'sd_safe_2', name: '交通接駁' }, { id: 'sd_safe_3', name: '夜間巡邏' }
    ]}
  ];

  const staff = [
    { id: 's_chen', name: '陳姵妤', phone: '0912-000-101', emergency: '', skills: ['急救'],
      assignments: [{ deptId: 'd_life', subDeptId: 'sd_life_1' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'on_track', taskText: '陪同 3 隊闖關關卡（大操場）', updatedAt: '14:12' } },
    { id: 's_huang', name: '黃苡瑄', phone: '0912-000-102', emergency: '', skills: [],
      assignments: [{ deptId: 'd_life', subDeptId: 'sd_life_1' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'reassigned', taskText: '臨時支援報到處人力', updatedAt: '14:05' } },
    { id: 's_lin', name: '林彥廷', phone: '0912-000-103', emergency: '', skills: [],
      assignments: [{ deptId: 'd_life', subDeptId: 'sd_life_2' }],
      attendance: { day1: true, day2: true, day3: true, day4: false, day5: false },
      status: { value: 'off_duty', taskText: '逾時未回報', updatedAt: '13:40' } },
    { id: 's_wang', name: '王建宏', phone: '0933-000-201', emergency: '', skills: ['急救'],
      assignments: [{ deptId: 'd_med', subDeptId: 'sd_med_1' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'on_track', taskText: '醫護站駐點', updatedAt: '14:14' } },
    { id: 's_hsu', name: '許庭瑋', phone: '0955-000-302', emergency: '', skills: ['駕照'],
      assignments: [{ deptId: 'd_tech', subDeptId: 'sd_tech_3' }, { deptId: 'd_safe', subDeptId: 'sd_safe_3' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'sos', taskText: 'SOS｜舞台器材倒塌，需支援', updatedAt: '14:16' } },
    { id: 's_chang', name: '張家豪', phone: '0955-000-301', emergency: '', skills: ['駕照'],
      assignments: [{ deptId: 'd_av', subDeptId: 'sd_tech_1' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'on_track', taskText: '大操場音控', updatedAt: '14:10' } },
    { id: 's_wu', name: '吳姿穎', phone: '0966-000-401', emergency: '', skills: [],
      assignments: [{ deptId: 'd_program', subDeptId: 'sd_program_1' }, { deptId: 'd_worship', subDeptId: 'sd_worship_1' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'idle', taskText: '待命中', updatedAt: '14:00' } },
    { id: 's_tsai', name: '蔡明軒', phone: '0977-000-501', emergency: '', skills: [],
      assignments: [{ deptId: 'd_admin', subDeptId: 'sd_admin_3' }],
      attendance: { day1: true, day2: true, day3: true, day4: true, day5: true },
      status: { value: 'on_track', taskText: '物資盤點', updatedAt: '14:08' } }
  ];

  /* 角色＝「職級」，每屆可自由增刪。
     ⚠ 這裡只放職級（總召／部長／同工…），不要放部門名稱。
        部門是另一條軸，存在 departments，一個人可同時屬於 2-3 個部門。
        「節目部才看得到全區積分榜」這種規則請用下面的 deptCaps，
        不要再建一個叫「節目部」的角色——那會讓人無法同時是同工又在節目部。 */
  const roles = [
    { id: 'r_admin', name: '總召', scopeType: 'all', builtin: true,
      caps: ['manage_departments', 'manage_staff', 'manage_schedule', 'manage_incidents', 'submit_squad_score', 'view_leaderboard', 'manage_roles', 'manage_dorms', 'manage_squads'] },
    { id: 'r_depthead', name: '部長', scopeType: 'department', builtin: false,
      caps: ['manage_schedule', 'manage_incidents', 'submit_squad_score', 'manage_dorms', 'manage_squads'] },
    { id: 'r_staff', name: '一般同工', scopeType: 'self', builtin: false,
      caps: [] }
  ];

  /* 由「所屬部門」賦予的能力。與角色能力聯集，兩者有其一即可。 */
  const deptCaps = [
    { id: 'dc_program_score', deptId: 'd_program', cap: 'submit_squad_score' },
    { id: 'dc_program_board', deptId: 'd_program', cap: 'view_leaderboard' }
  ];

  /* 帳號 = 同工（可不綁定） × 角色 */
  const accounts = [
    { id: 'a_admin', staffId: null, label: '總召帳號', roleId: 'r_admin', status: 'active' },
    { id: 'a_program', staffId: 's_wu', label: '', roleId: 'r_staff', status: 'active' },
    { id: 'a_chang', staffId: 's_chang', label: '', roleId: 'r_depthead', status: 'active' },
    { id: 'a_chen', staffId: 's_chen', label: '', roleId: 'r_staff', status: 'active' }
  ];

  const divisions = [
    { id: 'dv_red', name: '紅隊', leaderStaffId: null },
    { id: 'dv_blue', name: '藍隊', leaderStaffId: null },
    { id: 'dv_yellow', name: '黃隊', leaderStaffId: null },
    { id: 'dv_green', name: '綠隊', leaderStaffId: null }
  ];

  const squads = [
    { id: 'q1', divisionId: 'dv_red', name: '1 隊', score: 260, leaderStaffId: 's_chen', coLeaderStaffId: null },
    { id: 'q2', divisionId: 'dv_red', name: '2 隊', score: 198, leaderStaffId: null, coLeaderStaffId: null },
    { id: 'q3', divisionId: 'dv_blue', name: '3 隊', score: 285, leaderStaffId: 's_huang', coLeaderStaffId: null },
    { id: 'q4', divisionId: 'dv_blue', name: '4 隊', score: 210, leaderStaffId: null, coLeaderStaffId: null },
    { id: 'q5', divisionId: 'dv_yellow', name: '5 隊', score: 245, leaderStaffId: null, coLeaderStaffId: null },
    { id: 'q6', divisionId: 'dv_green', name: '6 隊', score: 230, leaderStaffId: null, coLeaderStaffId: null }
  ];

  const scoreEntries = [
    { id: uid('sc'), squadId: 'q3', points: 20, category: '團康', note: '闖關第一名', by: '節目部', ts: '13:45' },
    { id: uid('sc'), squadId: 'q5', points: 10, category: '秩序', note: '', by: '總召帳號', ts: '12:30' }
  ];

  const agendaItems = [
    { id: 'a1', dayId: 'day2', time: '08:00', title: '晨更', location: '大堂' },
    { id: 'a2', dayId: 'day2', time: '10:00', title: '分組查經', location: '各教室' },
    { id: 'a3', dayId: 'day2', time: '14:00', title: '分組遊戲時間', location: '大操場' },
    { id: 'a4', dayId: 'day2', time: '16:00', title: '技能課程', location: '各功能教室' },
    { id: 'a5', dayId: 'day2', time: '19:30', title: '晚會', location: '大堂' }
  ];

  const duties = [
    { id: uid('duty'), agendaItemId: 'a3', staffId: 's_chen', taskName: '陪同 3 隊闖關關卡', location: '大操場' },
    { id: uid('duty'), agendaItemId: 'a3', staffId: 's_chang', taskName: '大操場音控', location: '大操場' },
    { id: uid('duty'), agendaItemId: 'a1', staffId: 's_wu', taskName: '晨更敬拜帶領', location: '大堂' }
  ];

  const incidents = [
    { id: uid('inc'), type: '器材/場地', severity: 'critical', location: '大操場', desc: '舞台器材倒塌，需支援',
      reporterName: '許庭瑋', reportedAt: '14:16', status: 'reported', responderName: '', claimedAt: '', resolvedAt: '', note: '' },
    { id: uid('inc'), type: '人員受傷', severity: 'high', location: '醫護站', desc: '營員扭傷腳踝，已送醫護站',
      reporterName: '陳姵妤', reportedAt: '13:50', status: 'in_progress', responderName: '王建宏', claimedAt: '13:52', resolvedAt: '', note: '' }
  ];

  const activityLog = [
    { id: uid('log'), ts: nowStr(), text: '系統已載入測試版種子資料（v2：含角色/帳號/積分/流程表/寢室/小隊）' }
  ];

  return { campDays, departments, staff, roles, deptCaps, accounts, divisions, squads, scoreEntries, agendaItems, duties, incidents, activityLog,
    rundownSessions: seedRundown(), deptSchedule: seedDeptSchedule(),
    milestones: seedMilestones(), planbook: seedPlanbook(),
    campSessions: seedCampSessions(), prepTasks: seedPrepTasks(),
    boardTopics: seedBoardTopics(), boardReplies: seedBoardReplies(), boardVotes: [],
    campers: seedCampers(),
    buildings: seedBuildings(), floors: seedFloors(), rooms: seedRooms(),
    rollCall: seedRollCall(), notifications: seedNotifications() };
}

/* ---------- 籌備期：營隊日期、各部門籌備／執行項目、討論區 ---------- */
function isoDate(d) { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoDate(d); }
function todayIso() { return isoDate(new Date()); }

function seedCampSessions() {
  /* 示範用：營隊訂在今天起約 10 週後，讓甘特圖有東西看 */
  const start = addDays(todayIso(), 70);
  return [{ id: 'current', name: '青少年營隊', startDate: start, endDate: addDays(start, 4) }];
}
function seedPrepTasks() {
  const t = todayIso();
  const T = (deptId, title, s, e, status, ownerStaffId, phase) => ({ id: uid('tk'), deptId, title, phase: phase || 'prep',
    startDate: addDays(t, s), dueDate: addDays(t, e), ownerStaffId: ownerStaffId || null, status: status || 'todo', notes: '', remindDays: 3 });
  return [
    T('d_admin', '場地簽約與訂金', -21, -7, 'done', 's_wang'),
    T('d_admin', '報名表單上線', -5, 2, 'doing', 's_wang'),
    T('d_admin', '保險名單送出', 40, 60, 'todo'),
    T('d_program', '主題與晚會企劃初稿', -10, 5, 'doing', 's_wu'),
    T('d_program', '遊戲關卡設計', 5, 30, 'todo', 's_wu'),
    T('d_program', '開幕式彩排', 66, 69, 'todo', null, 'exec'),
    T('d_life', '隊輔招募與培訓', -3, 35, 'doing', 's_chen'),
    T('d_life', '分房分隊定稿', 50, 63, 'todo', 's_chang'),
    T('d_worship', '敬拜歌單與練團', 20, 60, 'todo'),
    T('d_med', '醫藥箱與保險確認', 45, 65, 'todo'),
    T('d_admin', '購買物資', -8, -2, 'blocked', 's_wang')
  ];
}
function seedBoardTopics() {
  const now = new Date().toISOString();
  return [
    { id: 'tp_demo1', title: '今年主題的方向？', body: '想聽大家的想法：今年要延續去年的「UPGRADE」，還是換一個新主題？歡迎直接丟關鍵字。', category: 'idea', deptId: null,
      authorAccountId: 'a_admin', authorName: '總召', status: 'open', pinned: true, createdAt: now, updatedAt: now },
    { id: 'tp_demo2', title: '晚會可以加入學員自己的見證時間', body: '去年學員回饋說最有感的是同儕分享，可以考慮每晚留 10 分鐘。', category: 'program', deptId: 'd_program',
      authorAccountId: 'a_program', authorName: '吳姿穎', status: 'open', pinned: false, createdAt: now, updatedAt: now }
  ];
}
function seedBoardReplies() {
  return [{ id: 'rp_demo1', topicId: 'tp_demo2', body: '贊成，生活輔導部可以幫忙先找願意分享的學員。', authorAccountId: 'a_chen', authorName: '陳姵妤', createdAt: new Date().toISOString() }];
}

/* 雲端第一次建庫時用的種子：只留制度與架構（部門、角色、管制點、企劃書、流程範本），
   不放示範的同工、學員、積分與事件——那些是假的人名，正式資料庫不該出現。 */
function cloudSeedData() {
  const d = seedData();
  ['staff', 'campers', 'rollCall', 'scoreEntries', 'incidents', 'duties', 'activityLog', 'notifications',
   'prepTasks', 'boardTopics', 'boardReplies', 'boardVotes', 'accounts'].forEach(k => { d[k] = []; });
  const nullStaff = o => Object.keys(o).forEach(k => { if (/StaffId$/.test(k)) o[k] = null; });
  ['divisions', 'squads', 'floors', 'rooms', 'buildings'].forEach(k => (d[k] || []).forEach(nullStaff));
  (d.squads || []).forEach(q => { q.score = 0; });
  d.campSessions = [{ id: 'current', name: '青少年營隊', startDate: '', endDate: '' }];
  /* 內建總召要有全部能力。種子只列了舊的 9 項，整批同步時會把資料庫裡新增的能力刪掉 */
  if (typeof CAPS !== 'undefined') (d.roles || []).forEach(r => { if (r.builtin) r.caps = Object.keys(CAPS); });
  d.activityLog = [{ id: uid('log'), ts: nowStr(), text: '資料庫建立完成，已載入部門、角色、籌備管制點與企劃書範本' }];
  return d;
}

/* 學員種子：gender M/F；squadId/roomId 為 null 代表未編入（供自動分配示範） */
function seedCampers() {
  const C = (id, name, gender, squadId, roomId) => ({ id, name, gender, squadId: squadId || null, roomId: roomId || null });
  return [
    C('c01', '林恩宇', 'M', 'q1', 'rm_a301'), C('c02', '張哲瑋', 'M', 'q1', 'rm_a301'),
    C('c03', '陳可欣', 'F', 'q1', 'rm_b201'), C('c04', '黃雨潔', 'F', 'q1', 'rm_b201'),
    C('c05', '劉承翰', 'M', 'q2', 'rm_a301'), C('c06', '楊子昊', 'M', 'q2', null),
    C('c07', '吳佳蓉', 'F', 'q2', 'rm_b201'), C('c08', '許恩慈', 'F', 'q2', null),
    C('c09', '鄭宇軒', 'M', 'q3', 'rm_a302'), C('c10', '謝以樂', 'M', 'q3', null),
    C('c11', '周芯瑜', 'F', 'q3', 'rm_b202'), C('c12', '簡愛珍', 'F', 'q3', null),
    C('c13', '蘇冠廷', 'M', 'q4', null), C('c14', '潘睿恩', 'M', 'q4', null),
    C('c15', '賴思妤', 'F', 'q4', null), C('c16', '郭沛蓁', 'F', 'q4', null),
    C('c17', '曾煥哲', 'M', null, null), C('c18', '洪立軒', 'M', null, null),
    C('c19', '范語彤', 'F', null, null), C('c20', '江品妍', 'F', null, null),
    C('c21', '魏丞佑', 'M', null, null), C('c22', '葉大衛', 'M', null, null),
    C('c23', '施約書', 'M', null, null), C('c24', '康以琳', 'F', null, null)
  ];
}

/* 宿舍棟 */
function seedBuildings() {
  return [
    { id: 'bd_a', name: 'A 棟' },
    { id: 'bd_b', name: 'B 棟' }
  ];
}

/* 樓層：captainStaffId＝整層宿舍長 */
function seedFloors() {
  return [
    { id: 'fl_a3', buildingId: 'bd_a', name: '3F', gender: 'M', captainStaffId: 's_chang' },
    { id: 'fl_b2', buildingId: 'bd_b', name: '2F', gender: 'F', captainStaffId: 's_chen' }
  ];
}

/* 寢室：capacity 4/6/8，gender M/F，captainStaffId＝房間室長 */
function seedRooms() {
  return [
    { id: 'rm_a301', floorId: 'fl_a3', name: 'A301', capacity: 8, gender: 'M', captainStaffId: 's_lin' },
    { id: 'rm_a302', floorId: 'fl_a3', name: 'A302', capacity: 6, gender: 'M', captainStaffId: null },
    { id: 'rm_b201', floorId: 'fl_b2', name: 'B201', capacity: 8, gender: 'F', captainStaffId: 's_huang' },
    { id: 'rm_b202', floorId: 'fl_b2', name: 'B202', capacity: 6, gender: 'F', captainStaffId: null }
  ];
}

/* 點名紀錄：一筆＝某營隊日某時段某位學員的狀態 */
function seedRollCall() {
  return [];
}

/* 通知 */
function seedNotifications() {
  return [
    { id: uid('nt'), type: 'general', title: '系統已就緒',
      body: '測試版已載入 2026 UPGRADE 範例資料，歡迎試用各項功能。',
      priority: 'normal', scope: 'all', scopeId: null, requiredCap: null,
      createdBy: '系統', createdAt: nowStr(), readBy: [] }
  ];
}

/* 籌備時程管制點：整合自 2026 UPGRADE 實戰時程（T=開營日） */
function seedMilestones() {
  const M = (phase, title, dept, criteria) => ({ id: uid('ms'), phase, title, dept, criteria, done: false });
  return [
    M('T-12週', '確定日期/場地/主題/預算框架', '總召＋行政部', '場地簽約、預算表 v1'),
    M('T-10週', '部門架構與部長人選確定', '總召', '組織圖定稿'),
    M('T-10週', '講員邀請確認', '總召＋課程部', '講員檔期書面回覆'),
    M('T-8週', '報名系統上線', '行政部', '表單＋繳費流程可用'),
    M('T-8週', '活動企劃初稿（含雨天備案）', '活動部', '企劃書送審'),
    M('T-6週', '工作坊講師邀請完成', '課程部', '講師名單＋課程規劃'),
    M('T-6週', '主視覺定稿、宣傳啟動', '媒體部', '首波宣傳發布'),
    M('T-4週', '第一次部長會議', '總召', '各部進度回報＋會議紀錄'),
    M('T-4週', '器材代購需求截止（附購買連結）', '全部門→行政部', '填報單代購欄關閉'),
    M('T-3週', '報名截止＋小隊/住房分配', '行政部＋隊輔部', '名單定稿'),
    M('T-2.5週', '器材需求填報截止', '全部門→行政部', '填報單填寫完畢'),
    M('T-2週', '隊輔訓（異象/領袖/技巧/資訊四模組）', '隊輔部', '完訓＋重點關卡試玩'),
    M('T-2週', '傷病處理紀錄表印製', '隊輔部→辦公室', '印製完成'),
    M('T-1~2週', '隊輔手冊/學員手冊付印', '隊輔部＋媒體部', '印製完成（學員手冊需總召校稿）'),
    M('T-1週', '保險名單送出', '行政部', '全員投保生效'),
    M('T-4天', '倉庫盤點：上車品項核對', '行政部＋各部門', '盤點勾稽完成'),
    M('T-4天', '現金預支核准領款', '行政部', '預支單核准（含鑰匙保證金/零用金）'),
    M('T-3天', '行前部長會議（最終確認）', '總召', '行前檢查清單全過'),
    M('T-1天', '隊輔完成全部學員聯繫', '隊輔部', '每隊回報聯繫率100%＋集合資訊送達'),
    M('第0天', '上貨→下貨→場佈→宿舍房檢', '全部門', '房檢清單完成（電燈/冷氣/馬桶/衛生紙）'),
    M('營期末', '撤營：場地復原＋器材回庫＋退宿檢查', '行政部主導', '點交單完成'),
    M('T+1週', '經費結算：單據彙整＋餘款繳回', '行政部', '預支對帳表平帳'),
    M('T+2週', '檢討會＋執行攻略更新歸檔', '總召＋全部長', '新版攻略交接下一屆')
  ];
}

/* 企劃書範本：可線上填寫的段落 */
function seedPlanbook() {
  const S = (title, content) => ({ id: uid('pb'), title, content });
  return [
    S('封面／基本資料', '活動名稱：\n主辦單位：高雄福氣教會\n督導牧者：\n總召：\n日期（含場佈/撤營）：\n地點：\n對象與人數：\n總預算：'),
    S('活動目的與主軸', '異象/目的：\n年度主題：\n包裝主題（敘事外衣）：\n　核心經文：\n　敘事骨架：\n　視覺語彙：\n　學員道具/紀念品：\n每日主軸：Day1 ／ Day2 ／ Day3 ／ Day4 \n成功指標（決志人數/新朋友比例/回訪率）：\n\n順序：先定異象主軸，再做包裝，不要倒過來。'),
    S('組織與分工', '節目部（部長：　）：每場聚會Run-down＋現場舞監\n敬拜部（部長：　）：歌單、練團、每場敬拜\n活動部（部長：　）：活動企劃＋關卡測試\n行政部（部長：　）：報名/經費/餐宿/器材/醫護\n課程部暨講員接待（部長：　）：工作坊＋講員接待\n媒體部（部長：　）：主視覺、手冊、每日快剪、社群\n禱告部（部長：　）：守望禱告＋現場禱告服事\n隊輔部（部長：　）：隊輔訓＋學員手冊＋小隊管理'),
    S('大會流程總表', '（依「流程表」分頁維護各場次Run-down，此處填每日框架）\n08:45 靈修＆早餐\n10:00-12:00 上午聚會\n12:00-13:00 午餐\n13:30-16:00 工作坊（Day2/3）\n16:00-17:30 大地活動/小隊時間\n17:30-18:30 晚餐\n18:50 晚會\n21:30 彈性小隊時間\n22:00 宿舍時間、23:30熄燈'),
    S('報名與費用制度', '預算管支出，這一章管收入與對外承諾。公告後不可更改，報名開放前要定稿。\n\n【報名費級距】\n學員・早鳥（截止日　/　）：\n學員・一般（　/　～　/　）：\n大會同工（含住宿）：\n大會同工（不含住宿）：\n部長同工：\n\n【補助與減免】\n本會學生崇拜補助（營後發放）：\n中低收入減免：\n手足減免（同家庭第二位以上）：\n外教會帶隊牧者：每隊一位全免\n※ 中低收與手足減免不得併領——報名表單要做成互斥選項\n\n【退費級距】\n全額退費至：\n退 50%：\n退 30%：\n不予退費起：\n※ 不退費起點必須早於遊覽車、學餐、保險的最終確認日，否則缺額由大會吸收\n\n【其他】\n核心同工與敬拜團入營預備日（開營前一日）：'),
    S('預算摘要', '技術（燈光音響）：\n場地：\n餐食（早60/午85/晚85 × 人數）：\n講師講員：\n行政雜支＋保險（50/人）＋接待：\n合計：\n\n制度：發票統編47717413／現金預支＋對帳表／餘款繳回'),
    S('器材與物資管制', 'T-4週 代購需求截止（附購買連結）\nT-2.5週 填報截止\nT-4天 倉庫盤點\n填報六要素：部門/品名數量規格/訂購方式/使用時段/暫放教會與否/抵達方式'),
    S('風險管理', '天候→每活動設雨備\n學員傷病→醫護站＋傷病紀錄表＋健保卡\n走失未歸→雙軌點名＋通報鏈（室長→宿舍長→小隊輔→總召）\n交通延誤→發車不候條款＋自行前往方案\n人力缺口→替換同工制度＋待命調度\n現金安全→專人保管＋收支分離'),
    S('附件清單', '1. 8部門工作職掌\n2. 預算表（含預支/對帳）\n3. 器材需求填報單\n4. 節目部流程（Run-down＋部門日程表）\n5. 行政部工作細流\n6. 赴會通知（學員版/同工版）\n7. 隊輔手冊/學員手冊\n8. 保險名單、住房分配、搭車名單')
  ];
}

/* 節目流程表（Run-down）種子：取自 2026 UPGRADE 節目部流程 Day1 */
function seedRundown() {
  return [
    { id: 'rs1', dayId: 'day1', title: '7/2（四）DAY 1【開幕式】午', items: [
      { id: uid('ri'), timeStart: '14:00', timeEnd: '14:05', content: '節目同工定位', people: '節目部', screen: '01_DAY1_午_座位圖\n02_快歌BGM', lights: '場燈全亮', audio: 'MAC音源', notes: '主持人14:10至後台Stand by' },
      { id: uid('ri'), timeStart: '14:15', timeEnd: '14:28', content: '主持引導入場', people: '蕭鈺承 弟兄\n李苡丞 姊妹', screen: '01_DAY1_午_座位圖\n02_快歌BGM', lights: '場燈全亮→微暗', audio: '主持手持*2：鈺承、苡丞\nMAC音源', notes: '樂手14:28上台' },
      { id: uid('ri'), timeStart: '14:28', timeEnd: '14:30', content: '倒數影片', people: '投影的人', screen: '03_倒數影片', lights: '場燈微暗', audio: 'MAC音源', notes: '影片倒數20秒歌手上台' },
      { id: uid('ri'), timeStart: '14:30', timeEnd: '15:00', content: '敬拜讚美\n1. Goodbye yesterday（快）\n2. Keep burning（快）\n3. 恩典的旋律（慢）', people: '高以謙 姊妹\n高以愛 姊妹\n高以恩 弟兄', screen: '敬拜動畫、歌詞', lights: '舞台燈', audio: '歌手手持*6\nCue mic*2：嘉緯、秉鴻', notes: '14:50 JO後台Stand by\n檢場：預備講台' },
      { id: uid('ri'), timeStart: '15:00', timeEnd: '15:25', content: '開幕・信息（一）', people: '楊易瑄 區長', screen: '06_講員PPT', lights: '場燈全亮', audio: '手持：易瑄', notes: '檢場：上講台、瓶裝水' },
      { id: uid('ri'), timeStart: '15:25', timeEnd: '15:40', content: '回應禱告', people: '楊易瑄 區長', screen: '禱告動畫', lights: '舞台燈', audio: '手持：易瑄＋敬拜團', notes: '15:20主持人後台預備\n檢場：撤講台' },
      { id: uid('ri'), timeStart: '15:51', timeEnd: '15:56', content: '報告事項', people: '蕭鈺承 弟兄\n李苡丞 姊妹', screen: '01_DAY1_午_報告事項', lights: '場燈全亮', audio: '主持手持*2', notes: '' },
      { id: uid('ri'), timeStart: '15:56', timeEnd: '16:00', content: '散場', people: '蕭鈺承 弟兄\n李苡丞 姊妹', screen: '01_DAY1_午_主視覺\n02_快歌BGM', lights: '場燈全亮', audio: '主持手持*2\nMAC音源', notes: '' }
    ]},
    { id: 'rs2', dayId: 'day1', title: '7/2（四）DAY 1【聚會一】晚會', items: [
      { id: uid('ri'), timeStart: '18:30', timeEnd: '18:35', content: '節目部定位 Final Check', people: '節目部', screen: '01_DAY1_晚_座位圖\n02_快歌BGM', lights: '場燈全亮', audio: 'MAC音源', notes: '18:30確認主持人在後台預備' },
      { id: uid('ri'), timeStart: '18:35', timeEnd: '18:50', content: '主持引導入場\n區呼加分\n小隊活動揭曉影片', people: '蕭鈺承 弟兄\n鄭安妤 姊妹\n陳映歡 姊妹', screen: '01_DAY1_晚_座位圖\n03_小隊活動揭曉影片', lights: '場燈全亮→舞台燈', audio: '主持手持*2＋演員手持*1\nMAC音源', notes: '18:40三區區長至後台預備\n檢場：準備破冰道具' },
      { id: uid('ri'), timeStart: '18:50', timeEnd: '18:58', content: '破冰【上學要準時】\n（拍氣球穿衣服）', people: '蕭鈺承 弟兄\n鄭安妤 姊妹', screen: '01_DAY1_晚_破冰PPT\n04_破冰BGM', lights: '規則：舞台燈／破冰：場燈全亮', audio: '主持手持*2\nMAC音源', notes: '檢場：上道具→撤道具、收氣球、舞台淨空\n18:54舞團、樂手後台Stand by' },
      { id: uid('ri'), timeStart: '18:58', timeEnd: '19:02', content: '開幕舞', people: '舞團', screen: '05_舞團影片', lights: '舞台燈', audio: 'MAC音源', notes: '樂手跟舞團一起上；表演結束歌手上' },
      { id: uid('ri'), timeStart: '19:02', timeEnd: '19:47', content: '敬拜讚美\n1. Goodbye yesterday（快）\n2. 我要跟隨（快）\n3. 祢永不改變（慢）\n4. 一生只為祢（慢）', people: '李秉鴻 弟兄\n陳詠歆 姊妹', screen: '敬拜動畫、歌詞', lights: '舞台燈', audio: '歌手手持*5\nCue mic*2：若緯、陳緯', notes: '敬拜尾聲俊慶哥至後台預備' },
      { id: uid('ri'), timeStart: '19:48', timeEnd: '20:48', content: '信息（二）', people: '米勒先知\n翻譯-楊易瑄區長', screen: '08_講員PPT', lights: '場燈全亮', audio: '耳掛*1：米勒先知\n手持*1：易瑄區長', notes: '檢場：上講台、氣泡水、圓桌椅' },
      { id: uid('ri'), timeStart: '20:48', timeEnd: '21:08', content: '回應禱告', people: '米勒先知\n翻譯-楊易瑄區長', screen: '敬拜動畫、歌詞', lights: '舞台燈', audio: '耳掛*1＋手持*1', notes: '檢場：撤講台；回應尾聲主持人至後台預備' },
      { id: uid('ri'), timeStart: '21:10', timeEnd: '21:25', content: '報告事項', people: '蕭鈺承 弟兄\n鄭安妤 姊妹', screen: '01_DAY1_晚_報告事項', lights: '場燈全亮', audio: '主持手持*2', notes: 'JO協助收回米勒牧師耳掛Mic' },
      { id: uid('ri'), timeStart: '21:25', timeEnd: '21:30', content: '散場', people: '蕭鈺承 弟兄\n鄭安妤 姊妹', screen: '01_DAY1_晚_主視覺\n02_快歌BGM', lights: '場燈全亮', audio: '主持手持*2\nMAC音源', notes: '' }
    ]}
  ];
}

/* 部門日程表種子：欄位對應本系統的部門，'main' 代表大會主流程欄 */
function seedDeptSchedule() {
  const E = (start, end, deptId, text) => ({ id: uid('de'), dayId: 'day1', timeStart: start, timeEnd: end, deptId, text });
  return [
    E('09:00', '09:30', 'main', '全體同工禱告｜營本部'),
    E('09:30', '12:00', 'main', '前置彩排'),
    E('12:30', '13:00', 'main', '【午餐】'),
    E('13:00', '14:30', 'main', '13:15-14:20 報到\n14:15-14:30 入場'),
    E('14:30', '16:00', 'main', '【開幕式】\n影片、敬拜、短講'),
    E('16:00', '17:30', 'main', '【小隊時間＆活動】'),
    E('17:30', '18:30', 'main', '【晚餐】'),
    E('18:30', '21:30', 'main', '【聚會一】晚會\n暖場、舞團、敬拜+EW、信息&回應'),
    E('21:30', '22:00', 'main', '【彈性小隊時間】'),
    E('22:00', '22:30', 'main', '宿舍時間'),

    E('09:30', '11:50', 'd_worship', '敬拜彩排／試音\n（開幕式＋晚會兩場）'),
    E('14:30', '16:00', 'd_worship', '開場敬拜、回應禱告\n聚會結束撤樂器'),
    E('17:00', '17:30', 'd_worship', '試音＋彩排'),
    E('18:30', '21:30', 'd_worship', '敬拜、End Worship\n回應禱告'),

    E('09:30', '12:00', 'd_tech', '敬拜彩排支援\n媒體匯入＋試播'),
    E('16:30', '17:00', 'd_tech', '舞團敬拜團彩排'),
    E('18:10', '18:30', 'd_tech', '媒體彩排／主持人彩排'),
    E('18:30', '21:30', 'd_tech', '晚會執行\n（音控/燈控/投影/場控）'),
    E('21:30', '22:00', 'd_tech', '整理隔天聚會檔案'),

    E('09:30', '12:00', 'd_admin', '報到處設置、場地巡視'),
    E('13:00', '14:30', 'd_admin', '學員報到引導'),
    E('18:30', '19:00', 'd_admin', '餐後整理'),
    E('22:00', '22:30', 'd_admin', '宿舍生活協助'),

    E('12:00', '12:30', 'd_life', '學員集合｜教會'),
    E('13:30', '14:30', 'd_life', '引導小隊集合\n14:15 引導入場'),
    E('16:00', '17:30', 'd_life', '小隊時間活動帶領、巡小隊'),
    E('18:30', '21:30', 'd_life', '晚會陪隊'),
    E('21:30', '22:00', 'd_life', '小隊時間'),
    E('22:00', '22:30', 'd_life', '學員回寢室、正隊輔開會'),

    E('09:30', '11:00', 'd_teach', '確認課程場地'),
    E('14:30', '16:00', 'd_teach', '開幕式聚會'),

    E('11:30', '13:00', 'd_meal', '午餐供應｜營本部'),
    E('17:00', '18:30', 'd_meal', '預備晚餐、晚餐供應')
  ];
}

function nowStr() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/* 雲端模式：資料在 Supabase，多人共用。未設定金鑰時自動退回本機模式。 */
async function loadDataAsync() {
  if (typeof Cloud !== 'undefined' && Cloud.isEnabled()) {
    await Cloud.seedIfEmpty(cloudSeedData());   // 資料庫全空時自動匯入（只含制度與架構，不含示範人名）
    return await Cloud.loadAll();
  }
  return loadData();
}

async function saveDataAsync(data) {
  if (typeof Cloud !== 'undefined' && Cloud.isEnabled()) {
    return await Cloud.saveAll(data);
  }
  saveData(data);
  return { changed: ['local'] };
}

async function resetDataAsync() {
  if (typeof Cloud !== 'undefined' && Cloud.isEnabled()) {
    /* 雲端模式：把記憶體資料換成種子資料後整批覆寫回資料庫 */
    const seeded = seedData();
    await Cloud.saveAll(seeded, { full: true });   // 重設：整批覆蓋，清掉不在種子裡的列
    return seeded;
  }
  return resetData();
}

function loadData() {
  const raw = safeStorage.get(STORAGE_KEY);
  if (!raw) {
    const seeded = seedData();
    saveData(seeded);
    return seeded;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed.roles || !parsed.accounts) throw new Error('old schema');
    let migrated = false;
    if (!parsed.rundownSessions) { parsed.rundownSessions = seedRundown(); migrated = true; }
    if (!parsed.deptSchedule) { parsed.deptSchedule = seedDeptSchedule(); migrated = true; }
    if (!parsed.milestones) { parsed.milestones = seedMilestones(); migrated = true; }
    if (!parsed.planbook) { parsed.planbook = seedPlanbook(); migrated = true; }
    if (!parsed.campSessions) { parsed.campSessions = seedCampSessions(); migrated = true; }
    if (!parsed.prepTasks) { parsed.prepTasks = seedPrepTasks(); migrated = true; }
    if (!parsed.boardTopics) { parsed.boardTopics = seedBoardTopics(); parsed.boardReplies = seedBoardReplies(); parsed.boardVotes = []; migrated = true; }
    /* v2.1 遷移：大隊正規化 + 學員 + 寢室 */
    if (!parsed.divisions) {
      const names = [];
      parsed.squads.forEach(q => { if (q.division && !names.includes(q.division)) names.push(q.division); });
      parsed.divisions = names.map((n, i) => ({ id: 'dv' + (i + 1), name: n, leaderStaffId: null }));
      parsed.squads.forEach(q => {
        const d = parsed.divisions.find(x => x.name === q.division);
        q.divisionId = d ? d.id : null;
        if (!('leaderStaffId' in q)) q.leaderStaffId = null;
        if (!('coLeaderStaffId' in q)) q.coLeaderStaffId = null;
        delete q.division;
      });
      migrated = true;
    }
    if (!parsed.campers) {
      parsed.campers = seedCampers();
      /* 舊資料的寢室 id 未必存在，種子學員的 roomId 對不上時清空 */
      migrated = true;
    }
    if (!parsed.rooms) { parsed.rooms = seedRooms(); migrated = true; }

    /* v2.2 遷移：寢室升級為 棟 → 樓層 → 房間 三層 */
    if (!parsed.buildings || !parsed.floors) {
      parsed.buildings = parsed.buildings || [{ id: 'bd_default', name: '宿舍' }];
      const bId = parsed.buildings[0].id;
      /* 依現有房間的性別各建一層，舊房間歸入對應樓層 */
      parsed.floors = parsed.floors || [];
      ['M', 'F'].forEach(g => {
        if (parsed.rooms.some(r => r.gender === g && !r.floorId)) {
          const fl = { id: uid('fl'), buildingId: bId, name: (g === 'M' ? '男生樓層' : '女生樓層'), gender: g, captainStaffId: null };
          parsed.floors.push(fl);
          parsed.rooms.forEach(r => { if (r.gender === g && !r.floorId) r.floorId = fl.id; });
        }
      });
      migrated = true;
    }
    parsed.rooms.forEach(r => {
      if (!('captainStaffId' in r)) { r.captainStaffId = null; migrated = true; }
      if (r.floorId && !parsed.floors.some(f => f.id === r.floorId)) { r.floorId = parsed.floors[0] ? parsed.floors[0].id : null; migrated = true; }
    });
    parsed.floors.forEach(f => { if (!('captainStaffId' in f)) { f.captainStaffId = null; migrated = true; } });

    if (!parsed.rollCall) { parsed.rollCall = seedRollCall(); migrated = true; }
    if (!parsed.notifications) { parsed.notifications = seedNotifications(); migrated = true; }

    parsed.campers.forEach(c => { if (c.roomId && !parsed.rooms.some(r => r.id === c.roomId)) c.roomId = null; });
    if (migrated) saveData(parsed);
    return parsed;
  } catch (e) {
    const seeded = seedData();
    saveData(seeded);
    return seeded;
  }
}

function saveData(data) {
  safeStorage.set(STORAGE_KEY, JSON.stringify(data));
}

function resetData() {
  safeStorage.remove(STORAGE_KEY);
  return loadData();
}

function logActivity(data, text) {
  /* 記下是哪個帳號做的：兩組總召帳號都叫「總召」，沒有 accountId 事後查不出是誰 */
  const who = (typeof currentAccount === 'function') ? currentAccount() : null;
  const actor = (typeof actorName === 'function') ? actorName() : null;
  data.activityLog.unshift({ id: uid('log'), ts: nowStr(), text, actor, accountId: who ? who.id : null });
  if (data.activityLog.length > 200) data.activityLog.length = 200;
}
