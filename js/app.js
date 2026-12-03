/* 畫面層：路由 + 各視圖 render + 表單/modal + 事件綁定
   權限模型（v2）：帳號 = 同工 × 角色；角色 = 範圍(scopeType) + 能力旗標(caps)，角色可自由增刪 */

let DATA = {};              /* 由 boot() 載入：單機模式讀 localStorage，雲端模式讀 Supabase */
let currentView = 'tasks';
let currentAccountId = 'a_admin';

/* 能力旗標定義（程式碼層的字典；角色勾選哪些旗標存在資料裡，每屆可自由配置） */
const CAPS = {
  manage_departments: '管理部門架構',
  manage_staff: '管理同工名單',
  manage_schedule: '管理排班/行程',
  manage_incidents: '認領/結案緊急事件',
  submit_squad_score: '提交小隊積分',
  view_leaderboard: '檢視全區積分榜',
  manage_roles: '管理角色與帳號',
  manage_dorms: '管理寢室分配',
  manage_squads: '管理小隊編制',
  manage_rollcall: '操作熄燈／起床點名',
  broadcast_notice: '發送公告通知',
  manage_tasks: '管理全部籌備項目',
  moderate_board: '管理討論區'
};

const SCOPE_TYPES = {
  all: '全營隊',
  department: '自己所屬部門',
  self: '僅自己'
};

const STATUS_LABELS = {
  on_track: { label: '照計畫執行', color: 'ok' },
  reassigned: { label: '臨時調度', color: 'warn' },
  off_duty: { label: '未回報', color: 'critical' },
  sos: { label: '緊急 SOS', color: 'critical' },
  idle: { label: '待命', color: 'idle' }
};

/* 儲存：雲端模式為非同步；寫入失敗時提示使用者而不是無聲失敗 */
async function save() {
  try {
    await saveDataAsync(DATA);
    setSyncState('ok');
  } catch (e) {
    console.error('儲存失敗', e);
    setSyncState('error', e.message || String(e));
    alert('儲存失敗，你剛才的變更可能沒有存到雲端。\n\n' + (e.message || e) + '\n\n請檢查網路後重新整理頁面確認。');
  }
}
function getDept(id) { return DATA.departments.find(d => d.id === id); }
function getStaff(id) { return DATA.staff.find(s => s.id === id); }
function getRole(id) { return DATA.roles.find(r => r.id === id); }
function getAgenda(id) { return DATA.agendaItems.find(a => a.id === id); }
function getSquad(id) { return DATA.squads.find(q => q.id === id); }
function getDivision(id) { return DATA.divisions.find(d => d.id === id); }
function getCamper(id) { return DATA.campers.find(c => c.id === id); }
function squadLabel(q) { const d = getDivision(q.divisionId); return (d ? d.name + '・' : '') + q.name; }
function genderLabel(g) { return g === 'M' ? '男' : '女'; }

function getBuilding(id) { return DATA.buildings.find(b => b.id === id); }
function getFloor(id) { return DATA.floors.find(f => f.id === id); }
function getRoom(id) { return DATA.rooms.find(r => r.id === id); }
function staffName(id) { return getStaff(id) ? getStaff(id).name : ''; }
function floorLabel(f) { const b = getBuilding(f.buildingId); return (b ? b.name + ' ' : '') + f.name; }

/* 內建角色補齊新能力旗標（舊資料遷移） */
function migrateRoleCaps() {
  let changed = false;
  const admin = (DATA.roles || []).find(r => r.builtin);
  if (admin) Object.keys(CAPS).forEach(c => { if (!admin.caps.includes(c)) { admin.caps.push(c); changed = true; } });
  const dh = (DATA.roles || []).find(r => r.id === 'r_depthead');
  if (dh) ['manage_dorms', 'manage_squads', 'manage_rollcall'].forEach(c => { if (!dh.caps.includes(c)) { dh.caps.push(c); changed = true; } });
  if (changed) save();   /* 射後不理：失敗已在 save() 內處理 */
}

/* ================= 通知系統 ================= */

const NOTICE_TYPES = {
  sos: { label: '緊急事件', priority: 'urgent' },
  rollcall: { label: '點名異常', priority: 'urgent' },
  reassign: { label: '臨時調度', priority: 'normal' },
  score: { label: '積分公布', priority: 'normal' },
  general: { label: '公告', priority: 'normal' },
  account_request: { label: '帳號申請', priority: 'high' }
};

/* 發出一則通知。scope：all／department／squad／room／floor；requiredCap 有值時只有具該能力者收得到 */
function notify(opts) {
  DATA.notifications.unshift({
    id: uid('nt'),
    type: opts.type || 'general',
    title: opts.title,
    body: opts.body || '',
    priority: opts.priority || (NOTICE_TYPES[opts.type] || {}).priority || 'normal',
    scope: opts.scope || 'all',
    scopeId: opts.scopeId || null,
    requiredCap: opts.requiredCap || null,
    createdBy: actorName(),
    createdAt: nowStr(),
    readBy: []
  });
  if (DATA.notifications.length > 200) DATA.notifications.length = 200;
}

/* 目前帳號收得到的通知 */
function visibleNotices() {
  const acc = currentAccount();
  const me = myStaff();
  const mine = myDeptIds();
  return DATA.notifications.filter(n => {
    if (n.requiredCap && !can(n.requiredCap)) return false;
    if (n.scope === 'all') return true;
    if (n.scope === 'department') return mine.has(n.scopeId) || currentRoleObj().scopeType === 'all';
    if (n.scope === 'squad') {
      if (currentRoleObj().scopeType === 'all') return true;
      const q = getSquad(n.scopeId);
      return !!(q && me && (q.leaderStaffId === me.id || q.coLeaderStaffId === me.id));
    }
    if (n.scope === 'room' || n.scope === 'floor') {
      if (currentRoleObj().scopeType === 'all') return true;
      if (!me) return false;
      if (n.scope === 'room') {
        const rm = getRoom(n.scopeId);
        if (rm && rm.captainStaffId === me.id) return true;
        const fl = rm ? getFloor(rm.floorId) : null;
        return !!(fl && fl.captainStaffId === me.id);
      }
      const fl = getFloor(n.scopeId);
      return !!(fl && fl.captainStaffId === me.id);
    }
    return true;
  });
}

function unreadCount() {
  const id = currentAccount().id;
  return visibleNotices().filter(n => !n.readBy.includes(id)).length;
}

function renderBell() {
  const badge = document.getElementById('bellBadge');
  if (!badge) return;
  const n = unreadCount();
  badge.textContent = n > 99 ? '99+' : n;
  badge.hidden = n === 0;
}

function toggleNoticePanel(forceClose) {
  const panel = document.getElementById('noticePanel');
  const btn = document.getElementById('bellBtn');
  if (!panel) return;
  const open = forceClose ? false : !panel.classList.contains('open');
  panel.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) renderNoticePanel();
}

function renderNoticePanel() {
  const list = document.getElementById('noticeList');
  if (!list) return;
  const accId = currentAccount().id;
  const items = visibleNotices();
  if (!items.length) {
    list.innerHTML = '<div class="empty-hint">目前沒有通知</div>';
  } else {
    list.innerHTML = items.slice(0, 40).map(n => {
      const unread = !n.readBy.includes(accId);
      return `<div class="notice-item ${unread ? 'unread' : ''} ${n.priority}">
        <div class="notice-top">
          <span class="notice-kind ${n.type}">${esc((NOTICE_TYPES[n.type] || {}).label || '通知')}</span>
          <span class="notice-time">${esc(n.createdAt)}</span>
        </div>
        <div class="notice-title">${esc(n.title)}</div>
        ${n.body ? `<div class="notice-body">${esc(n.body)}</div>` : ''}
      </div>`;
    }).join('');
  }
  /* 開啟即標記為已讀 */
  let changed = false;
  items.forEach(n => { if (!n.readBy.includes(accId)) { n.readBy.push(accId); changed = true; } });
  if (changed) { save();   /* 射後不理：失敗已在 save() 內處理 */ renderBell(); }
}

function openBroadcastModal() {
  const scopeOpts = [
    `<option value="all">全體同工</option>`,
    ...DATA.departments.map(d => `<option value="department:${d.id}">部門：${esc(d.name)}</option>`),
    ...DATA.floors.map(f => `<option value="floor:${f.id}">樓層：${esc(floorLabel(f))}</option>`),
    ...DATA.squads.map(q => `<option value="squad:${q.id}">小隊：${esc(squadLabel(q))}</option>`)
  ];
  const body = `
    <div class="field"><label>發送範圍</label><select id="f_nt_scope">${scopeOpts.join('')}</select></div>
    <div class="field"><label>標題 *</label><input type="text" id="f_nt_title" placeholder="例：明日 07:30 全體同工晨會"></div>
    <div class="field"><label>內容</label><textarea id="f_nt_body" placeholder="補充說明（選填）"></textarea></div>`;
  showModal('發送公告', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">發送</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const title = document.getElementById('f_nt_title').value.trim();
    if (!title) { alert('請輸入標題'); return; }
    const raw = document.getElementById('f_nt_scope').value;
    const [scope, scopeId] = raw.includes(':') ? raw.split(':') : [raw, null];
    notify({ type: 'general', title, body: document.getElementById('f_nt_body').value.trim(), scope, scopeId });
    logActivity(DATA, `${actorName()} 發送公告：${title}`);
    await save(); closeModal(); renderBell();
    if (currentView === 'notices') renderNotices();
  });
}

/* 通知一覽分頁 */
function renderNotices() {
  const root = document.getElementById('view-root');
  const canSend = can('broadcast_notice');
  const items = visibleNotices();
  let html = `<div class="section-toolbar"><h2>通知</h2>
    ${canSend ? `<button class="btn primary" id="newNoticeBtn">＋ 發送公告</button>` : ''}
  </div>
  <p class="view-caption">系統事件（緊急回報、點名異常、臨時調度、積分公布）會自動產生通知；公告可由具「${CAPS.broadcast_notice}」能力的帳號手動發送。你只會看到<b>發送範圍涵蓋你</b>的通知。</p>`;

  if (!items.length) html += `<div class="empty-hint">目前沒有通知</div>`;
  else {
    html += `<div class="notice-feed">` + items.map(n => `
      <div class="notice-card ${n.priority}">
        <div class="notice-top">
          <span class="notice-kind ${n.type}">${esc((NOTICE_TYPES[n.type] || {}).label || '通知')}</span>
          <span class="notice-scope">${esc(scopeLabel(n))}</span>
          <span class="notice-time">${esc(n.createdAt)}　${esc(n.createdBy)}</span>
        </div>
        <div class="notice-title">${esc(n.title)}</div>
        ${n.body ? `<div class="notice-body">${esc(n.body)}</div>` : ''}
      </div>`).join('') + `</div>`;
  }
  root.innerHTML = html;
  const b = document.getElementById('newNoticeBtn');
  if (b) b.addEventListener('click', openBroadcastModal);

  /* 進入本頁即全部標記已讀 */
  const accId = currentAccount().id;
  let changed = false;
  items.forEach(n => { if (!n.readBy.includes(accId)) { n.readBy.push(accId); changed = true; } });
  if (changed) { save();   /* 射後不理：失敗已在 save() 內處理 */ renderBell(); }
}

function scopeLabel(n) {
  if (n.scope === 'all') return '全體';
  if (n.scope === 'department') return '部門：' + (getDept(n.scopeId)?.name || '?');
  if (n.scope === 'squad') { const q = getSquad(n.scopeId); return '小隊：' + (q ? squadLabel(q) : '?'); }
  if (n.scope === 'floor') { const f = getFloor(n.scopeId); return '樓層：' + (f ? floorLabel(f) : '?'); }
  if (n.scope === 'room') { const r = getRoom(n.scopeId); return '寢室：' + (r ? r.name : '?'); }
  return '全體';
}

function currentAccount() { return DATA.accounts.find(a => a.id === currentAccountId) || DATA.accounts[0]; }
function currentRoleObj() { return getRole(currentAccount().roleId) || DATA.roles[0]; }
/* 能力有兩個來源，缺一不可：
   1. 職級（總召／部長／同工…）——總召指派的身份
   2. 所屬部門——例如節目部的人才看得到全區積分榜
   部門與職級是兩條獨立的軸：一個同工可以同時在 2-3 個部門，
   但職級只有一個。把部門寫成職級就是當初「節目部」被放進角色清單的錯誤。
   ⚠ 這裡只決定畫面顯示；真正的把關在 has_cap()（見 CLAUDE.md 約束 6）。 */
function can(cap) {
  if (currentRoleObj().caps.includes(cap)) return true;
  const mine = myDeptIds();
  return (DATA.deptCaps || []).some(dc => mine.has(dc.deptId) && dc.cap === cap);
}
function myStaff() { return getStaff(currentAccount().staffId); }
function actorName() { const s = myStaff(); return s ? s.name : (currentAccount().label || '系統帳號'); }
function accountDisplayName(a) {
  const s = getStaff(a.staffId);
  const r = getRole(a.roleId);
  return (r ? r.name : '?') + '｜' + (s ? s.name : (a.label || '功能帳號'));
}

function myDeptIds() {
  const me = myStaff();
  return me ? new Set(me.assignments.map(a => a.deptId)) : new Set();
}
function staffVisible(s) {
  const r = currentRoleObj();
  if (r.scopeType === 'all') return true;
  if (r.scopeType === 'self') return currentAccount().staffId === s.id;
  const mine = myDeptIds();
  return s.assignments.some(a => mine.has(a.deptId));
}
function isDeptAllowed(deptId) {
  const r = currentRoleObj();
  if (r.scopeType === 'all') return true;
  if (r.scopeType === 'self') return false;
  return myDeptIds().has(deptId);
}

function assignHtml(assignments) {
  return assignments.map(a => {
    const d = getDept(a.deptId);
    if (!d) return '';
    const sd = d.subDepts.find(x => x.id === a.subDeptId);
    return `<span class="dept-tag">${d.name.replace('部門', '')}${sd ? '・' + sd.name : ''}</span>`;
  }).join('');
}
function esc(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------------- modal helpers ---------------- */
function showModal(title, bodyHtml, footerHtml) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop"><div class="modal"><h3>${esc(title)}</h3>${bodyHtml}<div class="modal-actions">${footerHtml}</div></div></div>`;
  document.getElementById('modalBackdrop').addEventListener('click', e => { if (e.target.id === 'modalBackdrop') closeModal(); });
}
function closeModal() { document.getElementById('modal-root').innerHTML = ''; }

/* ================= 部門管理 ================= */
function renderDepartments() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_departments');
  let html = '';
  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_departments}」能力，此為唯讀畫面。</div>`;
  html += `<div class="section-toolbar"><h2>部門管理</h2>`;
  html += canManage ? `<button class="btn primary" id="addDeptBtn">＋ 新增大部門</button>` : '';
  html += `</div><div class="dept-grid">`;

  DATA.departments.forEach(d => {
    const staffCount = DATA.staff.filter(s => s.assignments.some(a => a.deptId === d.id)).length;
    html += `<div class="dept-card" data-dept-id="${d.id}">
      <div class="dept-card-head">
        ${canManage
          ? `<input class="name-edit" data-dept-name="${d.id}" value="${esc(d.name)}">`
          : `<span class="name-edit">${esc(d.name)}</span>`}
        <div class="dept-actions">
          <span style="font-size:11px;color:var(--text-faint);align-self:center;">${staffCount} 位同工</span>
          ${canManage ? `<button class="btn small danger" data-del-dept="${d.id}">刪除部門</button>` : ''}
        </div>
      </div>
      <div class="subdept-list">
        ${d.subDepts.map(sd => `<span class="subdept-chip">${esc(sd.name)}${canManage ? `<button data-del-subdept="${d.id}|${sd.id}">×</button>` : ''}</span>`).join('') || '<span class="empty-hint" style="padding:0;">尚無小部門</span>'}
      </div>
      ${canManage ? `<div class="add-subdept">
        <input type="text" placeholder="新增小部門名稱" data-new-subdept="${d.id}">
        <button class="btn small" data-add-subdept="${d.id}">＋ 新增</button>
      </div>` : ''}
    </div>`;
  });
  html += `</div>`;
  root.innerHTML = html;

  if (!canManage) return;

  document.getElementById('addDeptBtn').addEventListener('click', async () => {
    const name = prompt('新大部門名稱：');
    if (!name || !name.trim()) return;
    DATA.departments.push({ id: uid('d'), name: name.trim(), subDepts: [] });
    logActivity(DATA, `新增大部門「${name.trim()}」`);
    await save(); renderDepartments();
  });

  root.querySelectorAll('[data-dept-name]').forEach(input => {
    input.addEventListener('change', async () => {
      const d = getDept(input.getAttribute('data-dept-name'));
      const old = d.name;
      d.name = input.value.trim() || old;
      logActivity(DATA, `部門「${old}」改名為「${d.name}」`);
      await save(); renderDepartments();
    });
  });

  root.querySelectorAll('[data-del-dept]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del-dept');
      const d = getDept(id);
      const count = DATA.staff.filter(s => s.assignments.some(a => a.deptId === id)).length;
      if (count > 0) { alert(`尚有 ${count} 位同工掛在「${d.name}」底下，請先在同工名單移除或轉移指派後再刪除。`); return; }
      if (!confirm(`確定刪除大部門「${d.name}」？`)) return;
      DATA.departments = DATA.departments.filter(x => x.id !== id);
      logActivity(DATA, `刪除大部門「${d.name}」`);
      await save(); renderDepartments();
    });
  });

  root.querySelectorAll('[data-del-subdept]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const [deptId, subId] = btn.getAttribute('data-del-subdept').split('|');
      const d = getDept(deptId);
      const sd = d.subDepts.find(x => x.id === subId);
      const count = DATA.staff.filter(s => s.assignments.some(a => a.subDeptId === subId)).length;
      if (count > 0) { alert(`尚有 ${count} 位同工掛在「${sd.name}」底下，請先移除指派後再刪除。`); return; }
      d.subDepts = d.subDepts.filter(x => x.id !== subId);
      logActivity(DATA, `刪除小部門「${sd.name}」`);
      await save(); renderDepartments();
    });
  });

  root.querySelectorAll('[data-add-subdept]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const deptId = btn.getAttribute('data-add-subdept');
      const input = root.querySelector(`[data-new-subdept="${deptId}"]`);
      const name = input.value.trim();
      if (!name) return;
      const d = getDept(deptId);
      d.subDepts.push({ id: uid('sd'), name });
      logActivity(DATA, `在「${d.name}」新增小部門「${name}」`);
      await save(); renderDepartments();
    });
  });
}

/* ================= 同工名單 ================= */
let staffSearchTerm = '';
let staffDeptFilter = 'all';

function renderStaff() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_staff');
  const deptOptions = DATA.departments.filter(d => isDeptAllowed(d.id));

  let list = DATA.staff.filter(staffVisible);
  if (staffDeptFilter !== 'all') list = list.filter(s => s.assignments.some(a => a.deptId === staffDeptFilter));
  if (staffSearchTerm) list = list.filter(s => s.name.includes(staffSearchTerm));

  let html = `<div class="section-toolbar">
    <h2>同工名單（${list.length} / ${DATA.staff.length}）</h2>
    ${canManage ? `<button class="btn primary" id="addStaffBtn">＋ 新增同工</button>` : ''}
  </div>
  <div class="section-toolbar">
    <input type="text" id="staffSearch" placeholder="搜尋姓名..." value="${esc(staffSearchTerm)}" style="min-width:180px;">
    <select id="staffDeptFilter">
      <option value="all">全部部門</option>
      ${deptOptions.map(d => `<option value="${d.id}" ${staffDeptFilter === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
    </select>
  </div>
  <div class="table-wrap"><table>
    <thead><tr><th>姓名</th><th>所屬部門</th><th>到隊日</th><th>電話</th><th>目前狀態</th><th></th></tr></thead>
    <tbody>`;

  if (!list.length) html += `<tr><td colspan="6"><div class="empty-hint">沒有符合條件的同工</div></td></tr>`;

  list.forEach(s => {
    const days = DATA.campDays.filter(d => s.attendance[d.id]).map(d => d.label).join('、') || '無';
    const st = STATUS_LABELS[s.status.value] || STATUS_LABELS.idle;
    html += `<tr>
      <td><strong>${esc(s.name)}</strong></td>
      <td>${assignHtml(s.assignments)}</td>
      <td style="font-family:var(--font-mono);font-size:12px;color:var(--text-faint);">${esc(days)}</td>
      <td style="font-family:var(--font-mono);font-size:12px;color:var(--text-faint);">${esc(s.phone)}</td>
      <td>${st.label}</td>
      <td class="row-actions">
        ${canManage ? `<button class="btn small" data-edit-staff="${s.id}">編輯</button>
        <button class="btn small danger" data-del-staff="${s.id}">刪除</button>` : ''}
      </td>
    </tr>`;
  });
  html += `</tbody></table></div>`;
  root.innerHTML = html;

  const searchInput = document.getElementById('staffSearch');
  searchInput.addEventListener('input', () => { staffSearchTerm = searchInput.value; renderStaff(); });
  searchInput.focus();
  searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);

  document.getElementById('staffDeptFilter').addEventListener('change', e => { staffDeptFilter = e.target.value; renderStaff(); });

  const addBtn = document.getElementById('addStaffBtn');
  if (addBtn) addBtn.addEventListener('click', () => openStaffModal(null));
  root.querySelectorAll('[data-edit-staff]').forEach(btn => btn.addEventListener('click', () => openStaffModal(getStaff(btn.getAttribute('data-edit-staff')))));
  root.querySelectorAll('[data-del-staff]').forEach(btn => btn.addEventListener('click', async () => {
    const s = getStaff(btn.getAttribute('data-del-staff'));
    const linked = DATA.accounts.filter(a => a.staffId === s.id);
    if (linked.length) { alert(`「${s.name}」還綁定著 ${linked.length} 個帳號，請先到「角色與帳號」移除帳號。`); return; }
    if (!confirm(`確定刪除同工「${s.name}」？其相關任務指派也會一併移除。`)) return;
    DATA.staff = DATA.staff.filter(x => x.id !== s.id);
    DATA.duties = DATA.duties.filter(d => d.staffId !== s.id);
    logActivity(DATA, `刪除同工「${s.name}」`);
    await save(); renderStaff();
  }));
}

function openStaffModal(existing) {
  const isEdit = !!existing;
  const body = `
    <div class="field"><label>姓名 *</label><input type="text" id="f_name" value="${esc(existing?.name)}"></div>
    <div class="field"><label>電話</label><input type="tel" id="f_phone" value="${esc(existing?.phone)}"></div>
    <div class="field"><label>緊急聯絡人</label><input type="text" id="f_emergency" value="${esc(existing?.emergency)}"></div>
    <div class="field"><label>專長標籤（逗號分隔）</label><input type="text" id="f_skills" value="${esc((existing?.skills || []).join(', '))}"></div>
    <div class="field"><label>部門指派（可複選）</label>
      <div class="checkbox-grid">
        ${DATA.departments.map(d => {
          /* 「不分小組」是必要的：開通申請時只會拿到大部門，
             少了這個選項，subDeptId 為 null 的指派一編輯就會被清掉。 */
          const noSub = !existing?.assignments?.some(a => a.deptId === d.id && a.subDeptId) &&
                        existing?.assignments?.some(a => a.deptId === d.id);
          return `<label class="checkbox-chip"><input type="checkbox" name="assign" value="${d.id}|" ${noSub ? 'checked' : ''}>${esc(d.name.replace('部門', ''))}・不分小組</label>`
            + d.subDepts.map(sd => {
                const checked = existing?.assignments?.some(a => a.deptId === d.id && a.subDeptId === sd.id);
                return `<label class="checkbox-chip"><input type="checkbox" name="assign" value="${d.id}|${sd.id}" ${checked ? 'checked' : ''}>${esc(d.name.replace('部門', ''))}・${esc(sd.name)}</label>`;
              }).join('');
        }).join('')}
      </div>
    </div>
    <div class="field"><label>到隊日</label>
      <div class="checkbox-grid">
        ${DATA.campDays.map(day => {
          const checked = existing ? !!existing.attendance[day.id] : true;
          return `<label class="checkbox-chip"><input type="checkbox" name="attend" value="${day.id}" ${checked ? 'checked' : ''}>${day.label}</label>`;
        }).join('')}
      </div>
    </div>`;
  const footer = `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isEdit ? '儲存' : '新增'}</button>`;
  showModal(isEdit ? `編輯同工：${existing.name}` : '新增同工', body, footer);

  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const name = document.getElementById('f_name').value.trim();
    if (!name) { alert('請輸入姓名'); return; }
    const phone = document.getElementById('f_phone').value.trim();
    const emergency = document.getElementById('f_emergency').value.trim();
    const skills = document.getElementById('f_skills').value.split(',').map(s => s.trim()).filter(Boolean);
    const assignments = Array.from(document.querySelectorAll('input[name=assign]:checked')).map(cb => {
      const [deptId, subDeptId] = cb.value.split('|');
      return { deptId, subDeptId: subDeptId || null };
    });
    const attendance = {};
    Array.from(document.querySelectorAll('input[name=attend]:checked')).forEach(cb => { attendance[cb.value] = true; });

    if (isEdit) {
      Object.assign(existing, { name, phone, emergency, skills, assignments, attendance });
      logActivity(DATA, `編輯同工「${name}」資料`);
    } else {
      DATA.staff.push({ id: uid('s'), name, phone, emergency, skills, assignments, attendance, status: { value: 'idle', taskText: '', updatedAt: nowStr() } });
      logActivity(DATA, `新增同工「${name}」`);
    }
    await save(); closeModal(); renderStaff();
  });
}

/* ================= 時間表 ================= */
let timetableStaffFilter = 'all';

function renderTimetable() {
  const root = document.getElementById('view-root');
  const r = currentRoleObj();
  const canSchedule = can('manage_schedule');
  const selfOnly = r.scopeType === 'self';
  if (selfOnly) timetableStaffFilter = currentAccount().staffId || 'all';
  const visibleStaff = DATA.staff.filter(staffVisible);

  let html = `<p class="view-caption">此表列軸為<b>營隊現場主行程</b>，欄位依身份顯示不同深度 — 目前：<b>${esc(accountDisplayName(currentAccount()))}（範圍：${SCOPE_TYPES[r.scopeType]}）</b></p>`;
  html += `<div class="section-toolbar">
    <h2>時間表</h2>
    ${canSchedule ? `<button class="btn primary" id="addAgendaBtn">＋ 新增現場行程</button>` : ''}
  </div>
  <div class="section-toolbar">
    <label style="font-size:12px;color:var(--text-faint);align-self:center;">篩選同工：</label>
    <select id="ttStaffFilter" ${selfOnly ? 'disabled' : ''}>
      <option value="all" ${timetableStaffFilter === 'all' ? 'selected' : ''}>全部（管理模式）</option>
      ${visibleStaff.map(s => `<option value="${s.id}" ${timetableStaffFilter === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
    </select>
  </div>
  <div class="agenda-list">`;

  const items = DATA.agendaItems.slice().sort((a, b) => a.time.localeCompare(b.time));
  if (!items.length) html += `<div class="empty-hint">尚未建立現場行程</div>`;

  items.forEach(item => {
    let duties = DATA.duties.filter(d => d.agendaItemId === item.id);
    duties = duties.filter(d => visibleStaff.some(s => s.id === d.staffId));
    if (timetableStaffFilter !== 'all') duties = duties.filter(d => d.staffId === timetableStaffFilter);

    html += `<div class="agenda-row" data-agenda-id="${item.id}">
      <div class="agenda-head">
        <div><span class="agenda-time">${esc(item.time)}</span> <span class="agenda-title">${esc(item.title)}</span> <span class="agenda-loc">・${esc(item.location)}</span></div>
        <div style="display:flex;gap:6px;">
          ${canSchedule ? `<button class="btn small" data-add-duty="${item.id}">＋ 指派任務</button>
          <button class="btn small danger" data-del-agenda="${item.id}">刪除行程</button>` : ''}
        </div>
      </div>
      <div class="duty-list">
        ${duties.map(d => {
          const s = getStaff(d.staffId);
          return `<div class="duty-item"><span><span class="who">${esc(s ? s.name : '（已刪除）')}</span>　<span class="task">${esc(d.taskName)}${d.location ? '・' + esc(d.location) : ''}</span></span>
            ${canSchedule ? `<button class="btn small danger" data-del-duty="${d.id}">移除</button>` : ''}</div>`;
        }).join('') || `<div class="empty-hint" style="padding:4px 0;">${selfOnly ? '此時段你沒有排班，自由參與大會流程' : '此時段沒有符合條件的任務指派'}</div>`}
      </div>
    </div>`;
  });
  html += `</div>`;
  root.innerHTML = html;

  document.getElementById('ttStaffFilter').addEventListener('change', e => { timetableStaffFilter = e.target.value; renderTimetable(); });

  const addAgendaBtn = document.getElementById('addAgendaBtn');
  if (addAgendaBtn) addAgendaBtn.addEventListener('click', () => openAgendaModal());

  root.querySelectorAll('[data-del-agenda]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.getAttribute('data-del-agenda');
    if (!confirm('確定刪除這個現場行程？相關任務指派也會一併移除。')) return;
    DATA.agendaItems = DATA.agendaItems.filter(a => a.id !== id);
    DATA.duties = DATA.duties.filter(d => d.agendaItemId !== id);
    logActivity(DATA, `刪除現場行程「${getAgenda(id)?.title || id}」`);
    await save(); renderTimetable();
  }));

  root.querySelectorAll('[data-add-duty]').forEach(btn => btn.addEventListener('click', () => openDutyModal(btn.getAttribute('data-add-duty'))));

  root.querySelectorAll('[data-del-duty]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.getAttribute('data-del-duty');
    DATA.duties = DATA.duties.filter(d => d.id !== id);
    logActivity(DATA, `移除一筆任務指派`);
    await save(); renderTimetable();
  }));
}

function openAgendaModal() {
  const body = `
    <div class="field"><label>時段 *</label><input type="time" id="f_time" value="09:00"></div>
    <div class="field"><label>標題 *</label><input type="text" id="f_title" placeholder="例：分組遊戲時間"></div>
    <div class="field"><label>地點</label><input type="text" id="f_loc" placeholder="例：大操場"></div>`;
  showModal('新增現場行程', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const time = document.getElementById('f_time').value;
    const title = document.getElementById('f_title').value.trim();
    if (!title) { alert('請輸入標題'); return; }
    const loc = document.getElementById('f_loc').value.trim();
    DATA.agendaItems.push({ id: uid('a'), dayId: 'day2', time, title, location: loc });
    logActivity(DATA, `新增現場行程「${title}」（${time}）`);
    await save(); closeModal(); renderTimetable();
  });
}

function openDutyModal(agendaItemId) {
  const visibleStaff = DATA.staff.filter(staffVisible);
  const body = `
    <div class="field"><label>同工 *</label><select id="f_staff">${visibleStaff.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label>任務內容 *</label><input type="text" id="f_task" placeholder="例：陪同 3 隊闖關"></div>
    <div class="field"><label>地點</label><input type="text" id="f_loc" placeholder="例：大操場"></div>`;
  showModal('指派任務', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const staffId = document.getElementById('f_staff').value;
    const taskName = document.getElementById('f_task').value.trim();
    if (!taskName) { alert('請輸入任務內容'); return; }
    const loc = document.getElementById('f_loc').value.trim();
    DATA.duties.push({ id: uid('duty'), agendaItemId, staffId, taskName, location: loc });
    logActivity(DATA, `指派「${getStaff(staffId).name}」：${taskName}`);
    await save(); closeModal(); renderTimetable();
  });
}

/* ================= 即時動態 ================= */
let liveDeptFilter = 'all';

function renderLive() {
  const root = document.getElementById('view-root');
  const deptOptions = DATA.departments.filter(d => isDeptAllowed(d.id));
  let list = DATA.staff.filter(staffVisible);
  if (liveDeptFilter !== 'all') list = list.filter(s => s.assignments.some(a => a.deptId === liveDeptFilter));

  const counts = { on_track: 0, reassigned: 0, off_duty: 0, sos: 0, idle: 0 };
  list.forEach(s => { counts[s.status.value] = (counts[s.status.value] || 0) + 1; });

  let html = `<div class="section-toolbar"><h2>即時動態</h2>
    <select id="liveDeptFilter">
      <option value="all">全部部門</option>
      ${deptOptions.map(d => `<option value="${d.id}" ${liveDeptFilter === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
    </select>
  </div>
  <div class="status-summary">
    <div class="stat ok"><div class="num">${counts.on_track}</div><div class="lbl">照計畫執行</div></div>
    <div class="stat warn"><div class="num">${counts.reassigned}</div><div class="lbl">臨時調度</div></div>
    <div class="stat critical"><div class="num">${counts.off_duty + counts.sos}</div><div class="lbl">未回報／SOS</div></div>
    <div class="stat idle"><div class="num">${counts.idle}</div><div class="lbl">待命</div></div>
  </div>
  <div class="staff-card-grid">`;

  if (!list.length) html += `<div class="empty-hint">沒有符合條件的同工</div>`;

  list.forEach(s => {
    const st = STATUS_LABELS[s.status.value] || STATUS_LABELS.idle;
    const canUpdate = s.id === currentAccount().staffId || can('manage_staff');
    html += `<div class="staff-status-card" style="--status:var(--${st.color})" data-staff-id="${s.id}">
      <div class="name">${esc(s.name)}${s.id === currentAccount().staffId ? '（我）' : ''}</div>
      <div class="tags">${assignHtml(s.assignments)}</div>
      <div class="task-text">${esc(s.status.taskText) || '（尚未填寫任務內容）'}</div>
      <div style="font-size:11px;color:var(--text-faint);font-family:var(--font-mono);margin-bottom:8px;">最後更新 ${esc(s.status.updatedAt) || '—'}</div>
      ${canUpdate ? `<div class="row">
        <select data-status-select="${s.id}">
          ${Object.keys(STATUS_LABELS).map(k => `<option value="${k}" ${s.status.value === k ? 'selected' : ''}>${STATUS_LABELS[k].label}</option>`).join('')}
        </select>
      </div>
      <div class="row" style="margin-top:6px;">
        <input type="text" data-task-input="${s.id}" value="${esc(s.status.taskText)}" placeholder="目前任務描述">
        <button class="btn small primary" data-update-status="${s.id}">更新</button>
      </div>` : ''}
    </div>`;
  });
  html += `</div>`;
  root.innerHTML = html;

  const filterSel = document.getElementById('liveDeptFilter');
  if (filterSel) filterSel.addEventListener('change', e => { liveDeptFilter = e.target.value; renderLive(); });

  root.querySelectorAll('[data-update-status]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.getAttribute('data-update-status');
    const s = getStaff(id);
    const value = root.querySelector(`[data-status-select="${id}"]`).value;
    const taskText = root.querySelector(`[data-task-input="${id}"]`).value.trim();
    s.status = { value, taskText, updatedAt: nowStr() };
    if (value === 'reassigned') {
      notify({ type: 'reassign', title: `${s.name} 臨時調度`, body: taskText || '已回報臨時調度', scope: 'all' });
    } else if (value === 'sos') {
      notify({ type: 'sos', title: `${s.name} 發出 SOS`, body: taskText || '', scope: 'all', priority: 'urgent' });
    }
    logActivity(DATA, `${s.name} 回報現況：${STATUS_LABELS[value].label}${taskText ? '（' + taskText + '）' : ''}`);
    await save(); renderLive(); renderBell();
  }));
}

/* ================= 緊急事件 ================= */
function renderIncidents() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_incidents');
  let html = `<div class="section-toolbar"><h2>緊急事件</h2><button class="btn primary" id="reportIncidentBtn">🆘 回報事件</button></div>
    <p class="view-caption">回報 → 認領 → 處理中 → 已解決；認領後其他人畫面同步顯示「已由 OOO 處理中」。</p>
    <div class="kanban">`;

  const cols = [
    { key: 'reported', label: '已回報' },
    { key: 'in_progress', label: '處理中' },
    { key: 'resolved', label: '已解決' }
  ];

  cols.forEach(col => {
    const items = DATA.incidents.filter(i => i.status === col.key);
    html += `<div class="kanban-col"><div class="kanban-col-head"><h4>${col.label}</h4><span class="n">${items.length}</span></div>`;
    if (!items.length) html += `<div class="empty-hint">目前沒有事件</div>`;
    items.forEach(inc => {
      const sevClass = inc.severity === 'critical' ? '' : (inc.severity === 'high' ? 'high' : 'medium');
      html += `<div class="incident-card ${sevClass}">
        <div class="incident-type">${esc(inc.type)}</div>
        <div class="incident-desc">${esc(inc.desc)}</div>
        <div class="incident-meta">${esc(inc.location)} · ${esc(inc.reporterName)} 回報 · ${esc(inc.reportedAt)}</div>`;
      if (inc.status === 'reported') {
        html += canManage
          ? `<button class="btn small primary" data-claim="${inc.id}">認領處理</button>`
          : `<button class="btn small" disabled>需具備「${CAPS.manage_incidents}」能力</button>`;
      } else if (inc.status === 'in_progress') {
        html += `<div class="incident-claim">認領：${esc(inc.responderName)} · ${esc(inc.claimedAt)}</div>`;
        html += canManage
          ? `<button class="btn small primary" data-resolve="${inc.id}">標記已解決</button>`
          : `<button class="btn small" disabled>需具備「${CAPS.manage_incidents}」能力</button>`;
      } else {
        html += `<div class="incident-claim">認領：${esc(inc.responderName)} · ${esc(inc.claimedAt)}</div>`;
        html += `<div class="incident-resolved-note">已解決 · ${esc(inc.resolvedAt)}${inc.note ? '｜' + esc(inc.note) : ''}</div>`;
      }
      html += `</div>`;
    });
    html += `</div>`;
  });
  html += `</div>`;
  root.innerHTML = html;

  document.getElementById('reportIncidentBtn').addEventListener('click', openIncidentModal);

  root.querySelectorAll('[data-claim]').forEach(btn => btn.addEventListener('click', async () => {
    const inc = DATA.incidents.find(i => i.id === btn.getAttribute('data-claim'));
    inc.status = 'in_progress'; inc.responderName = actorName(); inc.claimedAt = nowStr();
    notify({ type: 'sos', title: `已由 ${actorName()} 處理中`, body: inc.desc,
      scope: 'all', requiredCap: 'manage_incidents' });
    logActivity(DATA, `${actorName()} 認領事件：${inc.desc}`);
    await save(); renderIncidents(); renderBell();
  }));
  root.querySelectorAll('[data-resolve]').forEach(btn => btn.addEventListener('click', async () => {
    const inc = DATA.incidents.find(i => i.id === btn.getAttribute('data-resolve'));
    const note = prompt('處理結果備註（選填）：') || '';
    inc.status = 'resolved'; inc.resolvedAt = nowStr(); inc.note = note;
    logActivity(DATA, `${actorName()} 將事件標記為已解決：${inc.desc}`);
    await save(); renderIncidents();
  }));
}

function openIncidentModal() {
  const body = `
    <div class="field"><label>事件類型 *</label><select id="f_type">
      <option>受傷</option><option>走失</option><option>器材/場地</option><option>安全</option><option>其他</option>
    </select></div>
    <div class="field"><label>嚴重程度</label><select id="f_sev">
      <option value="critical">緊急</option><option value="high">高</option><option value="medium">中</option>
    </select></div>
    <div class="field"><label>地點 *</label><input type="text" id="f_loc" placeholder="例：大操場"></div>
    <div class="field"><label>一句話描述 *</label><textarea id="f_desc" placeholder="簡述狀況"></textarea></div>`;
  showModal('🆘 回報緊急事件', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">送出</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const type = document.getElementById('f_type').value;
    const severity = document.getElementById('f_sev').value;
    const location = document.getElementById('f_loc').value.trim();
    const desc = document.getElementById('f_desc').value.trim();
    if (!location || !desc) { alert('請填寫地點與描述'); return; }
    DATA.incidents.unshift({
      id: uid('inc'), type, severity, location, desc,
      reporterName: actorName(), reportedAt: nowStr(), status: 'reported',
      responderName: '', claimedAt: '', resolvedAt: '', note: ''
    });
    notify({ type: 'sos', title: `緊急事件：${type}・${location}`, body: desc,
      scope: 'all', requiredCap: 'manage_incidents', priority: 'urgent' });
    logActivity(DATA, `${actorName()} 回報緊急事件：${desc}`);
    await save(); closeModal(); renderIncidents(); renderBell();
  });
}

/* ================= 小隊積分 ================= */
function renderScores() {
  const root = document.getElementById('view-root');
  const canSubmit = can('submit_squad_score');
  const canViewBoard = can('view_leaderboard');

  let html = `<div class="section-toolbar"><h2>小隊積分</h2></div><div class="score-layout">`;

  /* 提交區 */
  html += `<div class="card">
    <h4 class="card-title">提交積分</h4>`;
  if (canSubmit) {
    html += `
    <div class="field"><label>小隊</label><select id="sc_squad">
      ${DATA.squads.map(q => `<option value="${q.id}">${esc(squadLabel(q))}</option>`).join('')}
    </select></div>
    <div class="field"><label>分數（可為負數扣分）</label><input type="number" id="sc_points" value="10" step="5"></div>
    <div class="field"><label>類別</label><select id="sc_cat">
      <option>團康</option><option>秩序</option><option>公約遵守</option><option>信息回應</option><option>其他</option>
    </select></div>
    <div class="field"><label>備註（選填）</label><input type="text" id="sc_note" placeholder="例：闖關第一名"></div>
    <button class="btn primary" id="submitScoreBtn" style="width:100%;">提交</button>
    <p class="hint-text">提交後即時加總；${canViewBoard ? '你有榜單檢視權限，右側排名會即時更新。' : '你沒有榜單檢視權限，只會看到「已提交」確認，看不到排名。'}</p>`;
  } else {
    html += `<div class="locked-note">你目前的角色沒有「${CAPS.submit_squad_score}」能力。</div>`;
  }
  html += `</div>`;

  /* 榜單區 */
  html += `<div class="card">
    <h4 class="card-title">全區積分榜（即時加總）</h4>`;
  if (canViewBoard) {
    const sorted = DATA.squads.slice().sort((a, b) => b.score - a.score);
    const max = sorted[0] ? sorted[0].score : 1;
    html += `<div class="lb-list">` + sorted.map((q, i) => `
      <div class="lb-row">
        <span class="lb-rank">${String(i + 1).padStart(2, '0')}</span>
        <span class="lb-name"><span class="div">${esc(getDivision(q.divisionId)?.name || '')}</span>${esc(q.name)}</span>
        <span class="lb-score">${q.score}</span>
        <div class="lb-bar-track"><div class="lb-bar-fill" style="width:${Math.round(q.score / max * 100)}%"></div></div>
      </div>`).join('') + `</div>`;
  } else {
    html += `<div class="lb-locked">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
      <p>積分尚未公佈<br>僅具「${CAPS.view_leaderboard}」能力的帳號（如節目部、總召）可即時檢視全區排名</p>
    </div>`;
  }
  html += `</div></div>`;

  /* 提交明細 */
  if (canViewBoard) {
    html += `<div class="card" style="margin-top:16px;"><h4 class="card-title">積分明細（供覆核）</h4><div class="log-list">`;
    if (!DATA.scoreEntries.length) html += `<div class="empty-hint">尚無提交紀錄</div>`;
    DATA.scoreEntries.slice(0, 20).forEach(e => {
      const q = getSquad(e.squadId);
      html += `<div class="log-item"><span class="t">${esc(e.ts)}</span><span class="m">${esc(e.by)} 為 ${q ? esc(squadLabel(q)) : '?'} ${e.points >= 0 ? '加' : '扣'} ${Math.abs(e.points)} 分（${esc(e.category)}${e.note ? '：' + esc(e.note) : ''}）</span></div>`;
    });
    html += `</div></div>`;
  }

  root.innerHTML = html;

  const submitBtn = document.getElementById('submitScoreBtn');
  if (submitBtn) submitBtn.addEventListener('click', async () => {
    const squadId = document.getElementById('sc_squad').value;
    const points = parseInt(document.getElementById('sc_points').value, 10);
    if (isNaN(points) || points === 0) { alert('請輸入有效分數'); return; }
    const category = document.getElementById('sc_cat').value;
    const note = document.getElementById('sc_note').value.trim();
    const q = getSquad(squadId);
    q.score += points;
    DATA.scoreEntries.unshift({ id: uid('sc'), squadId, points, category, note, by: actorName(), ts: nowStr() });
    logActivity(DATA, `${actorName()} 為 ${squadLabel(q)} ${points >= 0 ? '加' : '扣'} ${Math.abs(points)} 分（${category}）`);
    await save(); renderScores();
    if (!can('view_leaderboard')) alert('已提交！（你沒有榜單檢視權限，排名由節目部公布）');
  });
}

/* ================= 角色與帳號 ================= */
function renderRoles() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_roles');
  let html = '';
  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_roles}」能力，此為唯讀畫面。</div>`;

  html += `<div class="section-toolbar"><h2>角色設定</h2>
    ${canManage ? `<button class="btn primary" id="addRoleBtn">＋ 新增角色</button>` : ''}</div>
  <p class="view-caption">每屆營隊的同工分類與層級不同——角色可自由新增/修改，每個角色由「可見範圍」＋「能力勾選」組成。</p>
  <div class="dept-grid">`;

  DATA.roles.forEach(r => {
    const usedBy = DATA.accounts.filter(a => a.roleId === r.id).length;
    html += `<div class="dept-card">
      <div class="dept-card-head">
        <span class="name-edit">${esc(r.name)}${r.builtin ? '<span class="builtin-tag">內建</span>' : ''}</span>
        <div class="dept-actions">
          <span style="font-size:11px;color:var(--text-faint);align-self:center;">${usedBy} 個帳號使用中・範圍：${SCOPE_TYPES[r.scopeType]}</span>
          ${canManage ? `<button class="btn small" data-edit-role="${r.id}">編輯</button>` : ''}
          ${canManage && !r.builtin ? `<button class="btn small danger" data-del-role="${r.id}">刪除</button>` : ''}
        </div>
      </div>
      <div class="subdept-list">
        ${r.caps.length ? r.caps.map(c => `<span class="subdept-chip cap">${esc(CAPS[c] || c)}</span>`).join('') : '<span class="empty-hint" style="padding:0;">無任何管理能力（僅基本查看/回報）</span>'}
      </div>
    </div>`;
  });
  html += `</div>`;

  /* 待審申請區：有人自助註冊並送出身分後會落在這裡。
     申請者自填的身分只是參考，真正的權限來自這裡指派的角色。 */
  const pendingAccs = DATA.accounts.filter(a => a.status === 'pending');
  if (canManage && pendingAccs.length) {
    html += `<div class="section-toolbar" style="margin-top:28px;">
      <h2>待審核的帳號申請 <span class="builtin-tag">${pendingAccs.length}</span></h2></div>
    <div class="table-wrap"><table>
      <thead><tr><th>姓名</th><th>電子郵件</th><th>自填身分</th><th>申請部門</th><th>補充說明</th><th></th></tr></thead><tbody>`;
    pendingAccs.forEach(a => {
      html += `<tr>
        <td><strong>${esc(a.label || '（未填）')}</strong></td>
        <td style="font-size:12px;">${esc(a.email || '')}</td>
        <td>${esc(IDENTITY_LABELS[a.requestedIdentity] || '未填')}</td>
        <td style="font-size:12px;">${(a.requestedDepartments || []).length
            ? (a.requestedDepartments || []).map(id => esc(getDept(id)?.name || id)).join('、')
            : '<span style="color:var(--text-faint);">未填</span>'}</td>
        <td style="font-size:12px;color:var(--text-faint);">${esc(a.requestedNote || '')}</td>
        <td class="row-actions">
          <button class="btn small primary" data-approve="${a.id}">審核</button>
          <button class="btn small danger" data-reject="${a.id}">拒絕</button>
        </td>
      </tr>`;
    });
    html += `</tbody></table></div>`;
  }

  /* 帳號區 */
  html += `<div class="section-toolbar" style="margin-top:28px;"><h2>帳號</h2>
    ${canManage ? `<button class="btn primary" id="addAccountBtn">＋ 新增帳號</button>` : ''}</div>
  <div class="table-wrap"><table>
    <thead><tr><th>帳號</th><th>綁定同工</th><th>角色</th><th>狀態</th><th></th></tr></thead><tbody>`;
  DATA.accounts.filter(a => a.status !== 'pending').forEach(a => {
    const s = getStaff(a.staffId);
    const disabled = a.status === 'disabled';
    html += `<tr${disabled ? ' style="opacity:.55;"' : ''}>
      <td><strong>${esc(accountDisplayName(a))}</strong>${a.id === currentAccountId ? '<span class="builtin-tag">目前登入</span>' : ''}</td>
      <td>${s ? esc(s.name) : '<span style="color:var(--text-faint);">功能帳號（未綁定）</span>'}</td>
      <td>${canManage ? `<select data-account-role="${a.id}">
        ${DATA.roles.map(r => `<option value="${r.id}" ${a.roleId === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
      </select>` : esc(getRole(a.roleId)?.name || '?')}</td>
      <td>${disabled ? '<span class="builtin-tag">已停用</span>' : '啟用中'}</td>
      <td class="row-actions">${canManage && a.id !== currentAccountId
        ? `<button class="btn small ${disabled ? '' : 'danger'}" data-toggle-account="${a.id}">${disabled ? '恢復' : '停用'}</button>`
        : ''}</td>
    </tr>`;
  });
  html += `</tbody></table></div>`;
  root.innerHTML = html;

  if (!canManage) return;

  document.getElementById('addRoleBtn').addEventListener('click', () => openRoleModal(null));
  root.querySelectorAll('[data-edit-role]').forEach(btn => btn.addEventListener('click', () => openRoleModal(getRole(btn.getAttribute('data-edit-role')))));
  root.querySelectorAll('[data-del-role]').forEach(btn => btn.addEventListener('click', async () => {
    const r = getRole(btn.getAttribute('data-del-role'));
    const usedBy = DATA.accounts.filter(a => a.roleId === r.id).length;
    if (usedBy > 0) { alert(`尚有 ${usedBy} 個帳號使用「${r.name}」角色，請先改指派其他角色再刪除。`); return; }
    if (!confirm(`確定刪除角色「${r.name}」？`)) return;
    DATA.roles = DATA.roles.filter(x => x.id !== r.id);
    logActivity(DATA, `刪除角色「${r.name}」`);
    await save(); renderRoles();
  }));

  root.querySelectorAll('[data-account-role]').forEach(sel => sel.addEventListener('change', async () => {
    const a = DATA.accounts.find(x => x.id === sel.getAttribute('data-account-role'));
    a.roleId = sel.value;
    logActivity(DATA, `帳號「${accountDisplayName(a)}」改為角色「${getRole(sel.value).name}」`);
    await save(); renderRoleSelect(); renderRoles();
  }));

  document.getElementById('addAccountBtn').addEventListener('click', () => {
    const unbound = DATA.staff.filter(s => !DATA.accounts.some(a => a.staffId === s.id));
    const body = `
      <div class="field"><label>綁定同工</label><select id="f_acc_staff">
        <option value="">（不綁定，建立功能帳號）</option>
        ${unbound.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
      </select></div>
      <div class="field"><label>功能帳號名稱（未綁定同工時使用）</label><input type="text" id="f_acc_label" placeholder="例：報到處平板"></div>
      <div class="field"><label>角色</label><select id="f_acc_role">
        ${DATA.roles.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}
      </select></div>`;
    showModal('新增帳號', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const staffId = document.getElementById('f_acc_staff').value || null;
      const label = document.getElementById('f_acc_label').value.trim();
      if (!staffId && !label) { alert('請綁定同工或填寫功能帳號名稱'); return; }
      const roleId = document.getElementById('f_acc_role').value;
      const acc = { id: uid('a'), staffId, label, roleId };
      DATA.accounts.push(acc);
      logActivity(DATA, `新增帳號「${accountDisplayName(acc)}」`);
      await save(); closeModal(); renderRoleSelect(); renderRoles();
    });
  });

  /* 帳號只停用不刪除：accounts 是 noDelete 集合（見 cloud.js 的說明），
     而且硬刪會讓 activity_log 失去歸屬。status='disabled' 後所有
     輔助函式（has_cap／my_scope…）都會立刻把它當成無權限。 */
  root.querySelectorAll('[data-toggle-account]').forEach(btn => btn.addEventListener('click', async () => {
    const a = DATA.accounts.find(x => x.id === btn.getAttribute('data-toggle-account'));
    const toDisable = a.status !== 'disabled';
    if (toDisable && !confirm(`確定停用帳號「${accountDisplayName(a)}」？對方將無法登入系統。`)) return;
    a.status = toDisable ? 'disabled' : 'active';
    logActivity(DATA, `${toDisable ? '停用' : '恢復'}帳號「${accountDisplayName(a)}」`);
    await save(); renderRoleSelect(); renderRoles();
  }));

  /* 開通申請：指派角色並轉為 active。角色是在這一刻才產生的，
     申請者自填的身分從頭到尾沒有任何權限意義。 */
  root.querySelectorAll('[data-approve]').forEach(btn => btn.addEventListener('click',
    () => openApproveModal(DATA.accounts.find(x => x.id === btn.getAttribute('data-approve')))));

  root.querySelectorAll('[data-reject]').forEach(btn => btn.addEventListener('click', async () => {
    const a = DATA.accounts.find(x => x.id === btn.getAttribute('data-reject'));
    if (!confirm(`拒絕「${a.label}」的申請？帳號會被停用，對方可以再次申請前請先聯絡他。`)) return;
    a.status = 'disabled';
    logActivity(DATA, `拒絕帳號申請「${a.label}」`);
    await save(); renderRoles();
  }));
}

/* 審核帳號申請。兩件事在這裡才真正發生：
   指派「職級」（roles）與編入「部門」（staff_departments）——
   申請者自填的身分與部門只是請求，到這一步由總召確認。 */
function openApproveModal(acc) {
  const requested = new Set(acc.requestedDepartments || []);
  const body = `
    <div class="field"><label>申請人</label>
      <div style="font-size:13px;line-height:1.8;">
        <strong>${esc(acc.label || '（未填姓名）')}</strong><br>
        ${esc(acc.email || '')}<br>
        自填身分：${esc(IDENTITY_LABELS[acc.requestedIdentity] || '未填')}
        ${acc.requestedNote ? `<br>補充：${esc(acc.requestedNote)}` : ''}
      </div>
    </div>
    <div class="field"><label>指派職級 *</label>
      <select id="f_ap_role">
        <option value="">請選擇…</option>
        ${DATA.roles.map(r => `<option value="${r.id}">${esc(r.name)}（${SCOPE_TYPES[r.scopeType]}）</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>編入部門（可複選，已勾選為申請人所填）</label>
      <div class="checkbox-grid">
        ${DATA.departments.map(d => `<label class="checkbox-chip">
          <input type="checkbox" name="ap_dept" value="${d.id}" ${requested.has(d.id) ? 'checked' : ''}>${esc(d.name.replace('部門', ''))}</label>`).join('')}
      </div>
    </div>
    <p class="empty-hint" style="padding:0;font-size:12px;">
      勾選部門會建立對應的同工資料並編入（小部門稍後可在「同工名單」調整）。
      不勾選則只給職級、不列入同工名單。</p>`;
  showModal('審核帳號申請', body,
    `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">開通</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const roleId = document.getElementById('f_ap_role').value;
    if (!roleId) { alert('請選擇要指派的職級。'); return; }
    const deptIds = Array.from(document.querySelectorAll('input[name=ap_dept]:checked')).map(cb => cb.value);
    const role = getRole(roleId);

    if (deptIds.length) {
      /* 小部門先留空，由總召之後在同工名單細調——
         同工編輯視窗有「不分小組」選項可以保住這種指派。 */
      const assignments = deptIds.map(deptId => ({ deptId, subDeptId: null }));
      let st = getStaff(acc.staffId);
      if (st) {
        st.assignments = assignments;
      } else {
        const attendance = {};
        DATA.campDays.forEach(d => { attendance[d.id] = true; });
        st = { id: uid('s'), name: acc.label || acc.email || '未具名', phone: '', emergency: '',
               skills: [], assignments, attendance,
               status: { value: 'idle', taskText: '', updatedAt: nowStr() } };
        DATA.staff.push(st);
        acc.staffId = st.id;
      }
    }

    acc.roleId = roleId;
    acc.status = 'active';
    const deptNames = deptIds.map(id => getDept(id)?.name || id).join('、');
    logActivity(DATA, `開通帳號「${acc.label}」：職級「${role.name}」${deptNames ? `，編入 ${deptNames}` : '（未編入部門）'}`);
    await save(); closeModal(); renderRoleSelect(); renderRoles();
  });
}

function openRoleModal(existing) {
  const isEdit = !!existing;
  const body = `
    <div class="field"><label>角色名稱 *</label><input type="text" id="f_role_name" value="${esc(existing?.name)}" ${existing?.builtin ? 'readonly' : ''}></div>
    <div class="field"><label>可見範圍</label><select id="f_role_scope" ${existing?.builtin ? 'disabled' : ''}>
      ${Object.keys(SCOPE_TYPES).map(k => `<option value="${k}" ${existing?.scopeType === k ? 'selected' : ''}>${SCOPE_TYPES[k]}</option>`).join('')}
    </select></div>
    <div class="field"><label>能力（勾選這個角色可以做的事）</label>
      <div class="checkbox-grid">
        ${Object.keys(CAPS).map(c => `<label class="checkbox-chip"><input type="checkbox" name="cap" value="${c}" ${existing?.caps?.includes(c) ? 'checked' : ''} ${existing?.builtin && c === 'manage_roles' ? 'disabled checked' : ''}>${CAPS[c]}</label>`).join('')}
      </div>
    </div>
    ${existing?.builtin ? '<p class="hint-text">內建「總召」角色的名稱、範圍與「管理角色與帳號」能力不可修改，避免把自己鎖在門外。</p>' : ''}`;
  showModal(isEdit ? `編輯角色：${existing.name}` : '新增角色', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isEdit ? '儲存' : '新增'}</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const name = document.getElementById('f_role_name').value.trim();
    if (!name) { alert('請輸入角色名稱'); return; }
    const scopeType = document.getElementById('f_role_scope').value;
    let caps = Array.from(document.querySelectorAll('input[name=cap]:checked')).map(cb => cb.value);
    if (existing?.builtin && !caps.includes('manage_roles')) caps.push('manage_roles');
    if (isEdit) {
      Object.assign(existing, existing.builtin ? { caps } : { name, scopeType, caps });
      logActivity(DATA, `編輯角色「${name}」`);
    } else {
      DATA.roles.push({ id: uid('r'), name, scopeType, caps, builtin: false });
      logActivity(DATA, `新增角色「${name}」（範圍：${SCOPE_TYPES[scopeType]}）`);
    }
    await save(); closeModal(); renderRoleSelect(); renderRoles();
  });
}

/* ================= 流程表（節目 Run-down + 部門日程表） ================= */
let rundownMode = 'show';   // 'show' 節目流程表 | 'dept' 部門日程表
let rundownDay = 'day1';

const GRID_START = 8 * 60;   // 08:00
const GRID_END = 23 * 60;    // 23:00
const GRID_STEP = 30;

function timeToMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
function minToTime(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function slotIndex(t) { return Math.max(0, Math.round((timeToMin(t) - GRID_START) / GRID_STEP)); }
function timeOptionsHtml(selected) {
  let out = '';
  for (let m = GRID_START; m <= GRID_END; m += GRID_STEP) {
    const t = minToTime(m);
    out += `<option value="${t}" ${t === selected ? 'selected' : ''}>${t}</option>`;
  }
  return out;
}
function nl2br(text) { return esc(text).replace(/\n/g, '<br>'); }

function renderRundown() {
  const root = document.getElementById('view-root');
  const canEdit = can('manage_schedule');

  let html = `<div class="section-toolbar">
    <h2>流程表</h2>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
      <select id="rdDaySelect">${DATA.campDays.map(d => `<option value="${d.id}" ${rundownDay === d.id ? 'selected' : ''}>${d.label}</option>`).join('')}</select>
      <div class="mode-switch">
        <button class="${rundownMode === 'show' ? 'active' : ''}" data-mode="show">節目流程表</button>
        <button class="${rundownMode === 'dept' ? 'active' : ''}" data-mode="dept">部門日程表</button>
      </div>
    </div>
  </div>`;

  html += rundownMode === 'show' ? renderShowRundownHtml(canEdit) : renderDeptGridHtml(canEdit);
  root.innerHTML = html;

  document.getElementById('rdDaySelect').addEventListener('change', e => { rundownDay = e.target.value; renderRundown(); });
  root.querySelectorAll('.mode-switch button').forEach(btn => btn.addEventListener('click', () => { rundownMode = btn.getAttribute('data-mode'); renderRundown(); }));

  if (rundownMode === 'show') bindShowRundownEvents(root, canEdit);
  else bindDeptGridEvents(root, canEdit);
}

/* ---- 節目流程表（Run-down）---- */
function renderShowRundownHtml(canEdit) {
  const sessions = DATA.rundownSessions.filter(s => s.dayId === rundownDay);
  let html = `<p class="view-caption">節目部 cue 表：一場聚會一張，逐條列出 時間／內容／人員／主畫面／燈控／音控／場控。橫向可捲動。</p>`;
  if (canEdit) html += `<div class="section-toolbar"><span></span><button class="btn" id="addSessionBtn">＋ 新增場次</button></div>`;
  if (!sessions.length) html += `<div class="empty-hint">這一天還沒有場次流程</div>`;

  sessions.forEach(s => {
    html += `<div class="rundown-session">
      <div class="rundown-session-head">
        <h3>${esc(s.title)}</h3>
        <div style="display:flex;gap:6px;">
          ${canEdit ? `<button class="btn small" data-add-item="${s.id}">＋ 新增一條</button>
          <button class="btn small danger" data-del-session="${s.id}">刪除場次</button>` : ''}
        </div>
      </div>
      <div class="table-wrap"><table class="rundown-table">
        <thead><tr>
          <th style="min-width:76px;">時間</th><th style="min-width:40px;">時長</th><th style="min-width:180px;">內容</th>
          <th style="min-width:120px;">人員</th><th style="min-width:140px;">主畫面</th>
          <th style="min-width:110px;">燈控</th><th style="min-width:150px;">音控</th><th style="min-width:180px;">場控＋檢場</th>
          ${canEdit ? '<th style="min-width:88px;"></th>' : ''}
        </tr></thead><tbody>`;
    const items = s.items.slice().sort((a, b) => a.timeStart.localeCompare(b.timeStart));
    if (!items.length) html += `<tr><td colspan="9"><div class="empty-hint">尚無流程項目</div></td></tr>`;
    items.forEach(it => {
      const mins = Math.max(0, timeToMin(it.timeEnd) - timeToMin(it.timeStart));
      html += `<tr>
        <td class="rd-time">${esc(it.timeStart)}<br>${esc(it.timeEnd)}</td>
        <td class="rd-mins">${mins}′</td>
        <td class="rd-content">${nl2br(it.content)}</td>
        <td>${nl2br(it.people)}</td>
        <td class="rd-media">${nl2br(it.screen)}</td>
        <td class="rd-media">${nl2br(it.lights)}</td>
        <td class="rd-media">${nl2br(it.audio)}</td>
        <td class="rd-notes">${nl2br(it.notes)}</td>
        ${canEdit ? `<td class="row-actions"><button class="btn small" data-edit-item="${s.id}|${it.id}">編輯</button><button class="btn small danger" data-del-item="${s.id}|${it.id}">刪</button></td>` : ''}
      </tr>`;
    });
    html += `</tbody></table></div></div>`;
  });
  return html;
}

function bindShowRundownEvents(root, canEdit) {
  if (!canEdit) return;
  const addSessionBtn = document.getElementById('addSessionBtn');
  if (addSessionBtn) addSessionBtn.addEventListener('click', async () => {
    const title = prompt('場次標題（例：7/3（五）DAY 2【聚會二】晚會）：');
    if (!title || !title.trim()) return;
    DATA.rundownSessions.push({ id: uid('rs'), dayId: rundownDay, title: title.trim(), items: [] });
    logActivity(DATA, `新增流程場次「${title.trim()}」`);
    await save(); renderRundown();
  });
  root.querySelectorAll('[data-del-session]').forEach(btn => btn.addEventListener('click', async () => {
    const s = DATA.rundownSessions.find(x => x.id === btn.getAttribute('data-del-session'));
    if (!confirm(`確定刪除場次「${s.title}」與其所有流程項目？`)) return;
    DATA.rundownSessions = DATA.rundownSessions.filter(x => x.id !== s.id);
    logActivity(DATA, `刪除流程場次「${s.title}」`);
    await save(); renderRundown();
  }));
  root.querySelectorAll('[data-add-item]').forEach(btn => btn.addEventListener('click', () => {
    openRundownItemModal(DATA.rundownSessions.find(x => x.id === btn.getAttribute('data-add-item')), null);
  }));
  root.querySelectorAll('[data-edit-item]').forEach(btn => btn.addEventListener('click', () => {
    const [sid, iid] = btn.getAttribute('data-edit-item').split('|');
    const s = DATA.rundownSessions.find(x => x.id === sid);
    openRundownItemModal(s, s.items.find(i => i.id === iid));
  }));
  root.querySelectorAll('[data-del-item]').forEach(btn => btn.addEventListener('click', async () => {
    const [sid, iid] = btn.getAttribute('data-del-item').split('|');
    const s = DATA.rundownSessions.find(x => x.id === sid);
    s.items = s.items.filter(i => i.id !== iid);
    logActivity(DATA, `刪除「${s.title}」的一條流程`);
    await save(); renderRundown();
  }));
}

function openRundownItemModal(session, existing) {
  const isEdit = !!existing;
  const body = `
    <div class="field-row">
      <div class="field"><label>開始 *</label><select id="f_start">${timeOptionsHtml(existing?.timeStart || '19:00')}</select></div>
      <div class="field"><label>結束 *</label><select id="f_end">${timeOptionsHtml(existing?.timeEnd || '19:30')}</select></div>
    </div>
    <div class="field"><label>內容 *</label><textarea id="f_content">${esc(existing?.content)}</textarea></div>
    <div class="field"><label>人員</label><textarea id="f_people">${esc(existing?.people)}</textarea></div>
    <div class="field"><label>主畫面（投影/媒體）</label><textarea id="f_screen">${esc(existing?.screen)}</textarea></div>
    <div class="field"><label>燈控</label><input type="text" id="f_lights" value="${esc(existing?.lights)}"></div>
    <div class="field"><label>音控</label><textarea id="f_audio">${esc(existing?.audio)}</textarea></div>
    <div class="field"><label>場控＋檢場備註</label><textarea id="f_notes">${esc(existing?.notes)}</textarea></div>`;
  showModal(isEdit ? '編輯流程項目' : `新增流程：${session.title}`, body,
    `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isEdit ? '儲存' : '新增'}</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const content = document.getElementById('f_content').value.trim();
    if (!content) { alert('請填寫內容'); return; }
    const data = {
      timeStart: document.getElementById('f_start').value,
      timeEnd: document.getElementById('f_end').value,
      content,
      people: document.getElementById('f_people').value.trim(),
      screen: document.getElementById('f_screen').value.trim(),
      lights: document.getElementById('f_lights').value.trim(),
      audio: document.getElementById('f_audio').value.trim(),
      notes: document.getElementById('f_notes').value.trim()
    };
    if (isEdit) Object.assign(existing, data);
    else session.items.push(Object.assign({ id: uid('ri') }, data));
    logActivity(DATA, `${isEdit ? '編輯' : '新增'}「${session.title}」流程：${content.split('\n')[0]}`);
    await save(); closeModal(); renderRundown();
  });
}

/* ---- 部門日程表（時段 × 部門格狀圖）---- */
function renderDeptGridHtml(canEdit) {
  const entries = DATA.deptSchedule.filter(e => e.dayId === rundownDay);
  const nSlots = (GRID_END - GRID_START) / GRID_STEP;
  const columns = [{ id: 'main', name: '大會流程' }].concat(DATA.departments.map(d => ({ id: d.id, name: d.name.replace('部門', '') })));

  /* 每欄先鋪 slot 陣列，放 entry 與 rowspan 佔位 */
  const colCells = {};
  columns.forEach(c => { colCells[c.id] = new Array(nSlots).fill(null); });
  entries.forEach(e => {
    if (!(e.deptId in colCells)) return;
    const start = slotIndex(e.timeStart);
    const span = Math.max(1, slotIndex(e.timeEnd) - start);
    if (colCells[e.deptId][start]) return; /* 重疊時保留先到者 */
    colCells[e.deptId][start] = { entry: e, span };
    for (let i = start + 1; i < Math.min(start + span, nSlots); i++) colCells[e.deptId][i] = 'occupied';
  });

  let html = `<p class="view-caption">列＝30 分鐘時段，欄＝大會流程＋各部門；欄位跟著「部門管理」的設定連動。${canEdit ? '點空白格可新增、點內容可編輯。' : ''}橫向可捲動。</p>`;
  html += `<div class="table-wrap"><table class="dg-table"><thead><tr><th class="dg-time-h">時間</th>`;
  columns.forEach(c => { html += `<th class="${c.id === 'main' ? 'dg-main-h' : ''}">${esc(c.name)}</th>`; });
  html += `</tr></thead><tbody>`;

  for (let i = 0; i < nSlots; i++) {
    const t = minToTime(GRID_START + i * GRID_STEP);
    html += `<tr><td class="dg-time">${t}</td>`;
    columns.forEach(c => {
      const cell = colCells[c.id][i];
      if (cell === 'occupied') return;
      if (cell) {
        html += `<td class="dg-cell filled ${c.id === 'main' ? 'main' : ''}" rowspan="${cell.span}" ${canEdit ? `data-edit-entry="${cell.entry.id}"` : ''}>
          <span class="dg-range">${esc(cell.entry.timeStart)}–${esc(cell.entry.timeEnd)}</span>${nl2br(cell.entry.text)}</td>`;
      } else {
        html += `<td class="dg-cell empty ${c.id === 'main' ? 'main' : ''}" ${canEdit ? `data-new-entry="${c.id}|${t}"` : ''}></td>`;
      }
    });
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;
  return html;
}

function bindDeptGridEvents(root, canEdit) {
  if (!canEdit) return;
  root.querySelectorAll('[data-new-entry]').forEach(td => td.addEventListener('click', () => {
    const [deptId, t] = td.getAttribute('data-new-entry').split('|');
    openDeptEntryModal(null, deptId, t);
  }));
  root.querySelectorAll('[data-edit-entry]').forEach(td => td.addEventListener('click', () => {
    openDeptEntryModal(DATA.deptSchedule.find(e => e.id === td.getAttribute('data-edit-entry')), null, null);
  }));
}

function openDeptEntryModal(existing, presetDept, presetStart) {
  const isEdit = !!existing;
  const deptId = existing ? existing.deptId : presetDept;
  const start = existing ? existing.timeStart : presetStart;
  const end = existing ? existing.timeEnd : minToTime(Math.min(GRID_END, timeToMin(presetStart) + 60));
  const columns = [{ id: 'main', name: '大會流程' }].concat(DATA.departments.map(d => ({ id: d.id, name: d.name })));
  const body = `
    <div class="field"><label>欄位（部門）</label><select id="f_dept">
      ${columns.map(c => `<option value="${c.id}" ${c.id === deptId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select></div>
    <div class="field-row">
      <div class="field"><label>開始</label><select id="f_start">${timeOptionsHtml(start)}</select></div>
      <div class="field"><label>結束</label><select id="f_end">${timeOptionsHtml(end)}</select></div>
    </div>
    <div class="field"><label>內容 *</label><textarea id="f_text">${esc(existing?.text)}</textarea></div>`;
  showModal(isEdit ? '編輯日程項目' : '新增日程項目', body,
    `${isEdit ? '<button class="btn danger" id="deleteBtn">刪除</button>' : ''}<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isEdit ? '儲存' : '新增'}</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  const delBtn = document.getElementById('deleteBtn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    DATA.deptSchedule = DATA.deptSchedule.filter(e => e.id !== existing.id);
    logActivity(DATA, `刪除部門日程：${existing.text.split('\n')[0]}`);
    await save(); closeModal(); renderRundown();
  });
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const text = document.getElementById('f_text').value.trim();
    if (!text) { alert('請填寫內容'); return; }
    const s = document.getElementById('f_start').value;
    const e2 = document.getElementById('f_end').value;
    if (timeToMin(e2) <= timeToMin(s)) { alert('結束時間需晚於開始時間'); return; }
    const data = { deptId: document.getElementById('f_dept').value, timeStart: s, timeEnd: e2, text };
    if (isEdit) Object.assign(existing, data);
    else DATA.deptSchedule.push(Object.assign({ id: uid('de'), dayId: rundownDay }, data));
    logActivity(DATA, `${isEdit ? '編輯' : '新增'}部門日程：${text.split('\n')[0]}`);
    await save(); closeModal(); renderRundown();
  });
}

/* ================= 共用：人員拖拉（寢室/小隊） ================= */

function personChip(person, opts) {
  const cls = 'person-chip ' + (person.type === 'staff' ? 'staff' : (person.gender === 'M' ? 'boy' : 'girl'));
  const drag = opts.canManage ? 'draggable="true"' : '';
  return `<span class="${cls}" ${drag} data-person="${person.key}" title="點擊可選擇移動位置">${esc(person.name)}${person.tag ? `<i>${esc(person.tag)}</i>` : ''}${person.type === 'staff' ? '<i>同工</i>' : ''}</span>`;
}

function bindDragDrop(root, canManage, onMove) {
  if (!canManage) return;
  root.querySelectorAll('[data-person]').forEach(chip => {
    chip.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', chip.getAttribute('data-person'));
      e.dataTransfer.effectAllowed = 'move';
    });
    chip.addEventListener('click', () => onMove(chip.getAttribute('data-person'), null, true));
  });
  root.querySelectorAll('[data-drop]').forEach(zone => {
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', e => {
      e.preventDefault(); zone.classList.remove('drag-over');
      const key = e.dataTransfer.getData('text/plain');
      if (key) onMove(key, zone.getAttribute('data-drop'), false);
    });
  });
}

/* ================= 寢室管理 ================= */
function roomOccupants(roomId) {
  const campers = DATA.campers.filter(c => c.roomId === roomId);
  const staff = DATA.staff.filter(s => s.roomId === roomId);
  return { campers, staff, count: campers.length + staff.length };
}

function renderRooms() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_dorms');

  const poolCampers = DATA.campers.filter(c => !c.roomId);
  const poolStaff = DATA.staff.filter(s => !s.roomId);

  let html = `<div class="section-toolbar"><h2>寢室管理</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${canManage ? `<button class="btn" id="autoRoomBtn">⚙ 自動分房</button>
      <button class="btn" id="addBuildingBtn">＋ 棟</button>
      <button class="btn" id="addFloorBtn">＋ 樓層</button>
      <button class="btn primary" id="addRoomBtn">＋ 寢室</button>` : ''}
    </div></div>`;
  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_dorms}」能力，此為唯讀畫面（僅相對應牧者／全職同工／部門部長／受指派同工可調整）。</div>`;
  else html += `<p class="view-caption">階層為 <b>棟 → 樓層（整層宿舍長）→ 寢室（室長）</b>。將人員<b>拖拉</b>到寢室卡片即完成分配，也可點擊人名選擇目的地。房間額滿或性別不符會擋下。</p>`;

  /* 未分配池 */
  html += `<div class="pool-card" data-drop="room:none">
    <div class="pool-title">未分房（拖到這裡＝移出寢室）</div>
    <div class="pool-row"><span class="pool-label">學員 ${poolCampers.length}</span>
      ${poolCampers.map(c => personChip({ key: 'c:' + c.id, name: c.name, gender: c.gender, type: 'camper', tag: genderLabel(c.gender) }, { canManage })).join('') || '<span class="empty-hint" style="padding:0;">（無）</span>'}
    </div>
    <div class="pool-row"><span class="pool-label">同工 ${poolStaff.length}</span>
      ${poolStaff.map(s => personChip({ key: 's:' + s.id, name: s.name, type: 'staff' }, { canManage })).join('') || '<span class="empty-hint" style="padding:0;">（無）</span>'}
    </div>
  </div>`;

  if (!DATA.buildings.length) html += `<div class="empty-hint">尚未建立宿舍棟，請先新增。</div>`;

  DATA.buildings.forEach(bd => {
    const floors = DATA.floors.filter(f => f.buildingId === bd.id);
    html += `<div class="building-block">
      <div class="building-head">
        ${canManage
          ? `<input class="name-edit bd-name" data-bd-name="${bd.id}" value="${esc(bd.name)}">`
          : `<span class="bd-name">${esc(bd.name)}</span>`}
        <span class="bd-meta">${floors.length} 個樓層・${DATA.rooms.filter(r => floors.some(f => f.id === r.floorId)).length} 間寢室</span>
        ${canManage && !floors.length ? `<button class="btn small danger" data-del-bd="${bd.id}">刪除棟</button>` : ''}
      </div>`;

    if (!floors.length) html += `<div class="empty-hint">此棟尚無樓層</div>`;

    floors.forEach(fl => {
      const rooms = DATA.rooms.filter(r => r.floorId === fl.id);
      const cap = rooms.reduce((n, r) => n + r.capacity, 0);
      const occ = rooms.reduce((n, r) => n + roomOccupants(r.id).count, 0);
      html += `<div class="floor-block">
        <div class="floor-head">
          <div class="floor-title">
            ${canManage
              ? `<input class="name-edit fl-name" data-fl-name="${fl.id}" value="${esc(fl.name)}">`
              : `<span class="fl-name">${esc(fl.name)}</span>`}
            <span class="room-gender ${fl.gender === 'M' ? 'boy' : 'girl'}">${genderLabel(fl.gender)}生樓層</span>
          </div>
          <div class="floor-right">
            <span class="captain-label">整層宿舍長
              ${canManage ? `<select data-fl-captain="${fl.id}">${staffOptionsHtml(fl.captainStaffId)}</select>`
                : `：${esc(staffName(fl.captainStaffId) || '未指定')}`}
            </span>
            <span class="floor-count">${occ} / ${cap}</span>
            ${canManage && !rooms.length ? `<button class="btn small danger" data-del-fl="${fl.id}">刪除樓層</button>` : ''}
          </div>
        </div>
        <div class="room-grid">`;

      if (!rooms.length) html += `<div class="empty-hint">此樓層尚無寢室</div>`;

      rooms.forEach(r => {
        const o = roomOccupants(r.id);
        const full = o.count >= r.capacity;
        html += `<div class="room-card ${full ? 'full' : ''}" data-drop="room:${r.id}">
          <div class="room-head">
            ${canManage
              ? `<input class="name-edit room-name" data-room-name="${r.id}" value="${esc(r.name)}">`
              : `<span class="room-name">${esc(r.name)}</span>`}
            <span class="room-gender ${r.gender === 'M' ? 'boy' : 'girl'}">${genderLabel(r.gender)}寢</span>
          </div>
          <div class="room-captain">室長
            ${canManage ? `<select data-room-captain="${r.id}">${staffOptionsHtml(r.captainStaffId)}</select>`
              : `：${esc(staffName(r.captainStaffId) || '未指定')}`}
          </div>
          <div class="room-meta">
            ${canManage ? `<select data-room-cap="${r.id}">
              ${[4, 6, 8].map(n => `<option value="${n}" ${r.capacity === n ? 'selected' : ''}>${n} 人房</option>`).join('')}
            </select>` : `<span>${r.capacity} 人房</span>`}
            <span class="room-count ${full ? 'full' : ''}">${o.count} / ${r.capacity}</span>
            ${canManage && o.count === 0 ? `<button class="btn small danger" data-del-room="${r.id}">刪除</button>` : ''}
          </div>
          <div class="room-body">
            ${o.campers.map(c => personChip({ key: 'c:' + c.id, name: c.name, gender: c.gender, type: 'camper', tag: c.squadId ? squadLabel(getSquad(c.squadId)) : '' }, { canManage })).join('')}
            ${o.staff.map(s => personChip({ key: 's:' + s.id, name: s.name, type: 'staff' }, { canManage })).join('')}
            ${o.count === 0 ? '<span class="empty-hint" style="padding:4px 0;">空房，拖人進來</span>' : ''}
          </div>
        </div>`;
      });
      html += `</div></div>`;
    });
    html += `</div>`;
  });

  root.innerHTML = html;

  async function movePerson(key, target, viaClick) {
    const [type, id] = key.split(':');
    const person = type === 'c' ? getCamper(id) : getStaff(id);
    if (!person) return;

    if (viaClick) {
      const options = [`<option value="room:none">未分房</option>`].concat(DATA.rooms.map(r => {
        const o = roomOccupants(r.id);
        const fl = getFloor(r.floorId);
        return `<option value="room:${r.id}">${esc((fl ? floorLabel(fl) + ' ' : '') + r.name)}（${genderLabel(r.gender)}寢 ${o.count}/${r.capacity}）</option>`;
      }));
      showModal(`移動：${person.name}`, `<div class="field"><label>目的地寢室</label><select id="f_move">${options.join('')}</select></div>`,
        `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">移動</button>`);
      document.getElementById('cancelBtn').addEventListener('click', closeModal);
      document.getElementById('submitBtn').addEventListener('click', () => {
        const t = document.getElementById('f_move').value;
        closeModal(); movePerson(key, t, false);
      });
      return;
    }

    const roomId = target.replace('room:', '');
    if (roomId === 'none') { person.roomId = null; }
    else {
      const room = getRoom(roomId);
      const o = roomOccupants(roomId);
      if (person.roomId === roomId) return;
      if (o.count >= room.capacity) { alert(`「${room.name}」已滿（${room.capacity} 人房）`); return; }
      if (type === 'c' && person.gender !== room.gender) { alert(`性別不符：${person.name} 是${genderLabel(person.gender)}生，「${room.name}」是${genderLabel(room.gender)}寢`); return; }
      person.roomId = roomId;
    }
    logActivity(DATA, `${actorName()} 將 ${person.name} ${roomId === 'none' ? '移出寢室' : '分配至 ' + getRoom(roomId).name}`);
    await save(); renderRooms();
  }

  bindDragDrop(root, canManage, movePerson);

  if (!canManage) return;

  /* --- 棟 --- */
  document.getElementById('addBuildingBtn').addEventListener('click', async () => {
    const name = prompt('宿舍棟名稱（例：A 棟）：');
    if (!name || !name.trim()) return;
    DATA.buildings.push({ id: uid('bd'), name: name.trim() });
    logActivity(DATA, `新增宿舍棟「${name.trim()}」`);
    await save(); renderRooms();
  });
  root.querySelectorAll('[data-bd-name]').forEach(input => input.addEventListener('change', async () => {
    const bd = getBuilding(input.getAttribute('data-bd-name'));
    const old = bd.name;
    bd.name = input.value.trim() || old;
    logActivity(DATA, `宿舍棟「${old}」改名為「${bd.name}」`);
    await save(); renderRooms();
  }));
  root.querySelectorAll('[data-del-bd]').forEach(btn => btn.addEventListener('click', async () => {
    const bd = getBuilding(btn.getAttribute('data-del-bd'));
    if (!confirm(`確定刪除「${bd.name}」？`)) return;
    DATA.buildings = DATA.buildings.filter(x => x.id !== bd.id);
    logActivity(DATA, `刪除宿舍棟「${bd.name}」`);
    await save(); renderRooms();
  }));

  /* --- 樓層 --- */
  document.getElementById('addFloorBtn').addEventListener('click', () => {
    if (!DATA.buildings.length) { alert('請先新增宿舍棟'); return; }
    const body = `
      <div class="field"><label>所屬棟</label><select id="f_fl_bd">${DATA.buildings.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></div>
      <div class="field"><label>樓層名稱 *</label><input type="text" id="f_fl_name" placeholder="例：3F"></div>
      <div class="field"><label>性別</label><select id="f_fl_gender"><option value="M">男生樓層</option><option value="F">女生樓層</option></select></div>`;
    showModal('新增樓層', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const name = document.getElementById('f_fl_name').value.trim();
      if (!name) { alert('請輸入樓層名稱'); return; }
      DATA.floors.push({ id: uid('fl'), buildingId: document.getElementById('f_fl_bd').value, name,
        gender: document.getElementById('f_fl_gender').value, captainStaffId: null });
      logActivity(DATA, `新增樓層「${name}」`);
      await save(); closeModal(); renderRooms();
    });
  });
  root.querySelectorAll('[data-fl-name]').forEach(input => input.addEventListener('change', async () => {
    const fl = getFloor(input.getAttribute('data-fl-name'));
    const old = fl.name;
    fl.name = input.value.trim() || old;
    logActivity(DATA, `樓層「${old}」改名為「${fl.name}」`);
    await save(); renderRooms();
  }));
  root.querySelectorAll('[data-del-fl]').forEach(btn => btn.addEventListener('click', async () => {
    const fl = getFloor(btn.getAttribute('data-del-fl'));
    if (!confirm(`確定刪除樓層「${fl.name}」？`)) return;
    DATA.floors = DATA.floors.filter(x => x.id !== fl.id);
    logActivity(DATA, `刪除樓層「${fl.name}」`);
    await save(); renderRooms();
  }));
  root.querySelectorAll('[data-fl-captain]').forEach(sel => sel.addEventListener('change', async () => {
    const fl = getFloor(sel.getAttribute('data-fl-captain'));
    fl.captainStaffId = sel.value || null;
    logActivity(DATA, `${floorLabel(fl)} 整層宿舍長設為 ${staffName(sel.value) || '未指定'}`);
    await save();
  }));

  /* --- 寢室 --- */
  document.getElementById('addRoomBtn').addEventListener('click', () => {
    if (!DATA.floors.length) { alert('請先新增樓層'); return; }
    const body = `
      <div class="field"><label>所屬樓層</label><select id="f_room_fl">${DATA.floors.map(f => `<option value="${f.id}" data-g="${f.gender}">${esc(floorLabel(f))}（${genderLabel(f.gender)}）</option>`).join('')}</select></div>
      <div class="field"><label>寢室名稱 *</label><input type="text" id="f_room_name" placeholder="例：A303"></div>
      <div class="field"><label>房型</label><select id="f_room_cap"><option value="4">4 人房</option><option value="6" selected>6 人房</option><option value="8">8 人房</option></select></div>
      <p class="hint-text">性別自動跟隨所屬樓層。</p>`;
    showModal('新增寢室', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const name = document.getElementById('f_room_name').value.trim();
      if (!name) { alert('請輸入寢室名稱'); return; }
      const flSel = document.getElementById('f_room_fl');
      const floorId = flSel.value;
      DATA.rooms.push({ id: uid('rm'), floorId, name,
        capacity: parseInt(document.getElementById('f_room_cap').value, 10),
        gender: getFloor(floorId).gender, captainStaffId: null });
      logActivity(DATA, `新增寢室「${name}」`);
      await save(); closeModal(); renderRooms();
    });
  });
  root.querySelectorAll('[data-room-name]').forEach(input => input.addEventListener('change', async () => {
    const r = getRoom(input.getAttribute('data-room-name'));
    const old = r.name;
    r.name = input.value.trim() || old;
    logActivity(DATA, `寢室「${old}」改名為「${r.name}」`);
    await save(); renderRooms();
  }));
  root.querySelectorAll('[data-room-cap]').forEach(sel => sel.addEventListener('change', async () => {
    const r = getRoom(sel.getAttribute('data-room-cap'));
    const newCap = parseInt(sel.value, 10);
    if (roomOccupants(r.id).count > newCap) { alert('目前人數超過新房型上限，請先移出人員'); renderRooms(); return; }
    r.capacity = newCap;
    logActivity(DATA, `寢室「${r.name}」改為 ${newCap} 人房`);
    await save(); renderRooms();
  }));
  root.querySelectorAll('[data-room-captain]').forEach(sel => sel.addEventListener('change', async () => {
    const r = getRoom(sel.getAttribute('data-room-captain'));
    r.captainStaffId = sel.value || null;
    logActivity(DATA, `寢室「${r.name}」室長設為 ${staffName(sel.value) || '未指定'}`);
    await save();
  }));
  root.querySelectorAll('[data-del-room]').forEach(btn => btn.addEventListener('click', async () => {
    const r = getRoom(btn.getAttribute('data-del-room'));
    if (!confirm(`確定刪除寢室「${r.name}」？`)) return;
    DATA.rooms = DATA.rooms.filter(x => x.id !== r.id);
    logActivity(DATA, `刪除寢室「${r.name}」`);
    await save(); renderRooms();
  }));

  /* --- 自動分房 --- */
  document.getElementById('autoRoomBtn').addEventListener('click', () => {
    const body = `
      <div class="field"><label>分配對象</label><select id="f_scope">
        <option value="unassigned">只分配目前未分房的學員</option>
        <option value="all">全部學員重新分房</option>
      </select></div>
      <p class="hint-text">規則：依性別對應男／女寢，同小隊盡量安排同房，依序填滿至額滿。同工不列入自動分房（請手動拖入）。</p>`;
    showModal('⚙ 自動分房', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">執行</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const scope = document.getElementById('f_scope').value;
      if (scope === 'all') DATA.campers.forEach(c => { c.roomId = null; });
      let assigned = 0, skipped = 0;
      ['M', 'F'].forEach(g => {
        const rooms = DATA.rooms.filter(r => r.gender === g);
        const list = DATA.campers.filter(c => c.gender === g && !c.roomId)
          .sort((a, b) => String(a.squadId).localeCompare(String(b.squadId)));
        list.forEach(c => {
          const room = rooms.find(r => roomOccupants(r.id).count < r.capacity);
          if (room) { c.roomId = room.id; assigned++; } else skipped++;
        });
      });
      logActivity(DATA, `自動分房完成：${assigned} 位學員已分配${skipped ? '，' + skipped + ' 位因床位不足未分配' : ''}`);
      await save(); closeModal(); renderRooms();
      if (skipped) alert(`床位不足：${skipped} 位學員尚未分房，請新增寢室後再次執行。`);
    });
  });
}

/* ================= 熄燈點名 ================= */
let rcDay = 'day2';
let rcSession = 'lights_out';

const RC_SESSIONS = { lights_out: '熄燈點名', wake_up: '起床點名' };
const RC_STATUS = {
  present: { label: '在房', color: 'ok' },
  absent: { label: '不在房', color: 'critical' },
  leave: { label: '請假', color: 'idle' }
};

function rcKey(camperId) { return DATA.rollCall.find(r => r.dayId === rcDay && r.session === rcSession && r.camperId === camperId); }
function rcSet(camperId, roomId, status) {
  const existing = rcKey(camperId);
  if (existing) { existing.status = status; existing.by = actorName(); existing.at = nowStr(); }
  else DATA.rollCall.push({ id: uid('rc'), dayId: rcDay, session: rcSession, camperId, roomId, status, by: actorName(), at: nowStr() });
}
function roomRcStat(roomId) {
  const campers = DATA.campers.filter(c => c.roomId === roomId);
  let done = 0, absent = 0;
  campers.forEach(c => { const r = rcKey(c.id); if (r) { done++; if (r.status === 'absent') absent++; } });
  return { total: campers.length, done, absent, complete: campers.length > 0 && done === campers.length };
}

function renderRollCall() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_rollcall');
  const me = myStaff();
  const isAll = currentRoleObj().scopeType === 'all';

  /* 室長只看自己的房、宿舍長看自己那層 */
  let floors = DATA.floors.slice();
  if (!isAll && me) {
    const myFloors = DATA.floors.filter(f => f.captainStaffId === me.id);
    const myRoomFloors = DATA.rooms.filter(r => r.captainStaffId === me.id).map(r => r.floorId);
    const scoped = floors.filter(f => myFloors.some(x => x.id === f.id) || myRoomFloors.includes(f.id));
    if (scoped.length) floors = scoped;
  }

  const allRooms = DATA.rooms.filter(r => floors.some(f => f.id === r.floorId));
  const scopedRooms = (!isAll && me)
    ? (allRooms.filter(r => r.captainStaffId === me.id || getFloor(r.floorId)?.captainStaffId === me.id).length
        ? allRooms.filter(r => r.captainStaffId === me.id || getFloor(r.floorId)?.captainStaffId === me.id)
        : allRooms)
    : allRooms;

  const totalCampers = DATA.campers.filter(c => scopedRooms.some(r => r.id === c.roomId)).length;
  const doneCount = scopedRooms.reduce((n, r) => n + roomRcStat(r.id).done, 0);
  const absentCount = scopedRooms.reduce((n, r) => n + roomRcStat(r.id).absent, 0);

  let html = `<div class="section-toolbar"><h2>熄燈點名</h2>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
      <select id="rcDaySel">${DATA.campDays.map(d => `<option value="${d.id}" ${rcDay === d.id ? 'selected' : ''}>${d.label}</option>`).join('')}</select>
      <div class="mode-switch">
        ${Object.keys(RC_SESSIONS).map(k => `<button class="${rcSession === k ? 'active' : ''}" data-rcs="${k}">${RC_SESSIONS[k]}</button>`).join('')}
      </div>
    </div></div>`;

  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_rollcall}」能力，此為唯讀畫面（點名由室長、宿舍長操作）。</div>`;
  else html += `<p class="view-caption">室長逐房勾選在房狀況；勾到<b>不在房</b>時系統會立即發出通知給該樓層宿舍長、營員所屬小隊輔與總召。</p>`;

  html += `<div class="status-summary">
    <div class="stat ok"><div class="num">${doneCount}</div><div class="lbl">已點名</div></div>
    <div class="stat idle"><div class="num">${Math.max(0, totalCampers - doneCount)}</div><div class="lbl">待點名</div></div>
    <div class="stat critical"><div class="num">${absentCount}</div><div class="lbl">不在房</div></div>
    <div class="stat warn"><div class="num">${scopedRooms.filter(r => roomRcStat(r.id).complete).length} / ${scopedRooms.length}</div><div class="lbl">完成房數</div></div>
  </div>`;

  if (!scopedRooms.length) html += `<div class="empty-hint">沒有可點名的寢室（請先在「寢室管理」建立寢室並分配學員）</div>`;

  floors.forEach(fl => {
    const rooms = scopedRooms.filter(r => r.floorId === fl.id);
    if (!rooms.length) return;
    const flDone = rooms.filter(r => roomRcStat(r.id).complete).length;
    html += `<div class="floor-block">
      <div class="floor-head">
        <div class="floor-title"><span class="fl-name">${esc(floorLabel(fl))}</span>
          <span class="room-gender ${fl.gender === 'M' ? 'boy' : 'girl'}">${genderLabel(fl.gender)}生</span></div>
        <div class="floor-right">
          <span class="captain-label">宿舍長：${esc(staffName(fl.captainStaffId) || '未指定')}</span>
          <span class="floor-count ${flDone === rooms.length ? 'ok' : ''}">${flDone} / ${rooms.length} 房完成</span>
        </div>
      </div>
      <div class="room-grid">`;

    rooms.forEach(r => {
      const campers = DATA.campers.filter(c => c.roomId === r.id);
      const st = roomRcStat(r.id);
      html += `<div class="room-card rc-card ${st.complete ? 'rc-done' : ''} ${st.absent ? 'rc-alert' : ''}">
        <div class="room-head">
          <span class="room-name">${esc(r.name)}</span>
          <span class="rc-progress">${st.done} / ${st.total}</span>
        </div>
        <div class="room-captain">室長：${esc(staffName(r.captainStaffId) || '未指定')}</div>
        <div class="rc-list">`;
      if (!campers.length) html += `<span class="empty-hint" style="padding:4px 0;">此房無人</span>`;
      campers.forEach(c => {
        const rec = rcKey(c.id);
        html += `<div class="rc-row">
          <span class="rc-name">${esc(c.name)}</span>
          <div class="rc-btns">
            ${Object.keys(RC_STATUS).map(k => `<button class="rc-btn ${k} ${rec && rec.status === k ? 'on' : ''}"
              ${canManage ? `data-rc="${c.id}|${r.id}|${k}"` : 'disabled'}>${RC_STATUS[k].label}</button>`).join('')}
          </div>
        </div>`;
      });
      html += `</div>`;
      if (canManage && campers.length) html += `<button class="btn small" style="width:100%;margin-top:8px;" data-rc-all="${r.id}">整房標記在房</button>`;
      html += `</div>`;
    });
    html += `</div></div>`;
  });

  root.innerHTML = html;

  document.getElementById('rcDaySel').addEventListener('change', e => { rcDay = e.target.value; renderRollCall(); });
  root.querySelectorAll('[data-rcs]').forEach(b => b.addEventListener('click', () => { rcSession = b.getAttribute('data-rcs'); renderRollCall(); }));

  if (!canManage) return;

  root.querySelectorAll('[data-rc]').forEach(btn => btn.addEventListener('click', async () => {
    const [camperId, roomId, status] = btn.getAttribute('data-rc').split('|');
    const c = getCamper(camperId);
    rcSet(camperId, roomId, status);
    const room = getRoom(roomId);
    if (status === 'absent') {
      const fl = getFloor(room.floorId);
      notify({
        type: 'rollcall',
        title: `${room.name}：${c.name} 不在房`,
        body: `${DATA.campDays.find(d => d.id === rcDay)?.label || ''} ${RC_SESSIONS[rcSession]}，${c.name}（${c.squadId ? squadLabel(getSquad(c.squadId)) : '未分隊'}）未在寢室，請協助確認。`,
        scope: 'all', priority: 'urgent'
      });
      if (fl) logActivity(DATA, `點名異常：${room.name} ${c.name} 不在房，已通知 ${floorLabel(fl)} 宿舍長與總召`);
      else logActivity(DATA, `點名異常：${room.name} ${c.name} 不在房`);
    } else {
      logActivity(DATA, `${actorName()} 點名 ${room.name} ${c.name}：${RC_STATUS[status].label}`);
    }
    await save(); renderRollCall(); renderBell();
  }));

  root.querySelectorAll('[data-rc-all]').forEach(btn => btn.addEventListener('click', async () => {
    const roomId = btn.getAttribute('data-rc-all');
    const room = getRoom(roomId);
    DATA.campers.filter(c => c.roomId === roomId).forEach(c => rcSet(c.id, roomId, 'present'));
    logActivity(DATA, `${actorName()} 將 ${room.name} 整房標記為在房`);
    await save(); renderRollCall();
  }));
}

/* ================= 小隊管理 ================= */
function squadMembers(squadId) { return DATA.campers.filter(c => c.squadId === squadId); }

function staffOptionsHtml(selected) {
  return `<option value="">（未指定）</option>` + DATA.staff.map(s => `<option value="${s.id}" ${selected === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
}

function renderSquads() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_squads');
  const pool = DATA.campers.filter(c => !c.squadId);

  let html = `<div class="section-toolbar"><h2>小隊管理</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${canManage ? `<button class="btn" id="autoSquadBtn">⚙ 自動分隊</button>
      <button class="btn" id="addCamperBtn">＋ 新增學員</button>
      <button class="btn primary" id="addSquadBtn">＋ 新增小隊</button>` : ''}
    </div></div>`;
  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_squads}」能力，此為唯讀畫面（僅相對應牧者/全職/部長/受指派同工可調整）。</div>`;
  else html += `<p class="view-caption">學員<b>拖拉</b>到小隊卡片即完成編隊（也可點擊人名選擇）。區長/隊輔/副隊輔用下拉選單指定。</p>`;

  html += `<div class="pool-card" data-drop="squad:none">
    <div class="pool-title">未分隊學員（${pool.length}）——拖到這裡＝移出小隊</div>
    <div class="pool-row">
      ${pool.map(c => `<span style="position:relative;display:inline-flex;align-items:center;">${personChip({ key: 'c:' + c.id, name: c.name, gender: c.gender, type: 'camper', tag: genderLabel(c.gender) }, { canManage })}${canManage ? `<button class="chip-del" data-del-camper="${c.id}" title="刪除學員">×</button>` : ''}</span>`).join('') || '<span class="empty-hint" style="padding:0;">全部學員已分隊</span>'}
    </div>
  </div>`;

  DATA.divisions.forEach(dv => {
    const squads = DATA.squads.filter(q => q.divisionId === dv.id);
    if (!squads.length && !canManage) return;
    html += `<div class="division-block">
      <div class="division-head">
        <h3>${esc(dv.name)}</h3>
        <span class="division-leader">區長：
          ${canManage ? `<select data-dv-leader="${dv.id}">${staffOptionsHtml(dv.leaderStaffId)}</select>`
            : esc(getStaff(dv.leaderStaffId)?.name || '（未指定）')}
        </span>
      </div>
      <div class="squad-grid">`;
    squads.forEach(q => {
      const members = squadMembers(q.id);
      html += `<div class="squad-card" data-drop="squad:${q.id}">
        <div class="squad-head"><span class="squad-name">${esc(q.name)}</span><span class="squad-count">${members.length} 人</span></div>
        <div class="squad-leaders">
          <label>隊輔${canManage ? `<select data-sq-leader="${q.id}">${staffOptionsHtml(q.leaderStaffId)}</select>` : `：${esc(getStaff(q.leaderStaffId)?.name || '未指定')}`}</label>
          <label>副隊輔${canManage ? `<select data-sq-coleader="${q.id}">${staffOptionsHtml(q.coLeaderStaffId)}</select>` : `：${esc(getStaff(q.coLeaderStaffId)?.name || '未指定')}`}</label>
        </div>
        <div class="squad-body">
          ${members.map(c => personChip({ key: 'c:' + c.id, name: c.name, gender: c.gender, type: 'camper' }, { canManage })).join('') || '<span class="empty-hint" style="padding:4px 0;">尚無隊員</span>'}
        </div>
      </div>`;
    });
    html += `</div></div>`;
  });
  root.innerHTML = html;

  async function moveCamper(key, target, viaClick) {
    const [type, id] = key.split(':');
    if (type !== 'c') { if (!viaClick) alert('小隊成員僅限學員；隊輔請用下拉選單指定'); return; }
    const camper = getCamper(id);
    if (!camper) return;

    if (viaClick) {
      const options = [`<option value="squad:none">未分隊</option>`].concat(DATA.squads.map(q =>
        `<option value="squad:${q.id}">${esc(squadLabel(q))}（${squadMembers(q.id).length} 人）</option>`));
      showModal(`移動：${camper.name}`, `<div class="field"><label>目的地小隊</label><select id="f_move">${options.join('')}</select></div>`,
        `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">移動</button>`);
      document.getElementById('cancelBtn').addEventListener('click', closeModal);
      document.getElementById('submitBtn').addEventListener('click', () => {
        const t = document.getElementById('f_move').value;
        closeModal(); moveCamper(key, t, false);
      });
      return;
    }

    const squadId = target.replace('squad:', '');
    camper.squadId = squadId === 'none' ? null : squadId;
    logActivity(DATA, `${actorName()} 將 ${camper.name} ${squadId === 'none' ? '移出小隊' : '編入 ' + squadLabel(getSquad(squadId))}`);
    await save(); renderSquads();
  }

  bindDragDrop(root, canManage, moveCamper);

  if (!canManage) return;

  root.querySelectorAll('[data-dv-leader]').forEach(sel => sel.addEventListener('change', async () => {
    const dv = getDivision(sel.getAttribute('data-dv-leader'));
    dv.leaderStaffId = sel.value || null;
    logActivity(DATA, `${dv.name} 區長設為 ${getStaff(sel.value)?.name || '未指定'}`);
    await save();
  }));
  root.querySelectorAll('[data-sq-leader]').forEach(sel => sel.addEventListener('change', async () => {
    const q = getSquad(sel.getAttribute('data-sq-leader'));
    q.leaderStaffId = sel.value || null;
    logActivity(DATA, `${squadLabel(q)} 隊輔設為 ${getStaff(sel.value)?.name || '未指定'}`);
    await save();
  }));
  root.querySelectorAll('[data-sq-coleader]').forEach(sel => sel.addEventListener('change', async () => {
    const q = getSquad(sel.getAttribute('data-sq-coleader'));
    q.coLeaderStaffId = sel.value || null;
    logActivity(DATA, `${squadLabel(q)} 副隊輔設為 ${getStaff(sel.value)?.name || '未指定'}`);
    await save();
  }));

  document.getElementById('addSquadBtn').addEventListener('click', () => {
    const body = `
      <div class="field"><label>所屬大隊</label><select id="f_sq_dv">${DATA.divisions.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
      <div class="field"><label>小隊名稱 *</label><input type="text" id="f_sq_name" placeholder="例：7 隊"></div>`;
    showModal('新增小隊', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const name = document.getElementById('f_sq_name').value.trim();
      if (!name) { alert('請輸入小隊名稱'); return; }
      DATA.squads.push({ id: uid('q'), divisionId: document.getElementById('f_sq_dv').value, name, score: 0, leaderStaffId: null, coLeaderStaffId: null });
      logActivity(DATA, `新增小隊「${name}」`);
      await save(); closeModal(); renderSquads();
    });
  });

  document.getElementById('addCamperBtn').addEventListener('click', () => {
    const body = `
      <div class="field"><label>姓名 *</label><input type="text" id="f_c_name"></div>
      <div class="field"><label>性別</label><select id="f_c_gender"><option value="M">男</option><option value="F">女</option></select></div>`;
    showModal('新增學員', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const name = document.getElementById('f_c_name').value.trim();
      if (!name) { alert('請輸入姓名'); return; }
      DATA.campers.push({ id: uid('c'), name, gender: document.getElementById('f_c_gender').value, squadId: null, roomId: null });
      logActivity(DATA, `新增學員「${name}」`);
      await save(); closeModal(); renderSquads();
    });
  });

  root.querySelectorAll('[data-del-camper]').forEach(btn => btn.addEventListener('click', async e => {
    e.stopPropagation();
    const c = getCamper(btn.getAttribute('data-del-camper'));
    if (!confirm(`確定刪除學員「${c.name}」？`)) return;
    DATA.campers = DATA.campers.filter(x => x.id !== c.id);
    logActivity(DATA, `刪除學員「${c.name}」`);
    await save(); renderSquads();
  }));

  document.getElementById('autoSquadBtn').addEventListener('click', () => {
    const body = `
      <div class="field"><label>分配對象</label><select id="f_scope">
        <option value="unassigned">只分配未分隊學員</option>
        <option value="all">全部學員重新分隊</option>
      </select></div>
      <div class="field"><label class="checkbox-chip" style="display:inline-flex;"><input type="checkbox" id="f_balance" checked>男女比例盡量平均</label></div>
      <p class="hint-text">規則：每次把學員分給目前人數最少的小隊，直到分完（人數自動平均）。分完後仍可拖拉微調。</p>`;
    showModal('⚙ 自動分隊', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">執行</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const scope = document.getElementById('f_scope').value;
      const balance = document.getElementById('f_balance').checked;
      if (scope === 'all') DATA.campers.forEach(c => { c.squadId = null; });
      let list = DATA.campers.filter(c => !c.squadId);
      if (balance) {
        const m = list.filter(c => c.gender === 'M'), f = list.filter(c => c.gender === 'F');
        list = [];
        while (m.length || f.length) { if (m.length) list.push(m.shift()); if (f.length) list.push(f.shift()); }
      }
      list.forEach(c => {
        const target = DATA.squads.slice().sort((a, b) => squadMembers(a.id).length - squadMembers(b.id).length)[0];
        if (target) c.squadId = target.id;
      });
      logActivity(DATA, `自動分隊完成：${list.length} 位學員已編入小隊`);
      await save(); closeModal(); renderSquads();
    });
  });
}

/* ================= 執行攻略（部門職掌／籌備時程／企劃書） ================= */
let playbookMode = 'depts';

/* 8 部門工作職掌知識庫：整合自 2026 UPGRADE 各部門工作職掌文件 */
const PLAYBOOK_DEPTS = [
  { name: '節目部', leaders: '督導 Jovie｜詩妍、若緯（音樂總監）', sections: [
    { title: '籌備', items: ['聚會節目設計規劃、流程安排與彩排時間安排（產出每場 Run-down）', '與視覺投影及燈控討論現場視覺畫面與舞台設計'] },
    { title: '現場', items: ['擔任現場舞監，安排後台人員（後台集合→確認流程→禱告）', '橫向統籌：後台、敬拜團、招待、舞團、主持、整造'] }
  ]},
  { name: '敬拜部', leaders: '督導 若緯、陳緯｜以謙、詠歆', sections: [
    { title: '籌備', items: ['與教會牧者確認、協調敬拜團歌單與器材', '敬拜團員招募', '協調營隊前與營隊間練團時間（配合每場試音→彩排）'] },
    { title: '現場', items: ['要求服事人員非上台期間仍專注參與聚會信息'] }
  ]},
  { name: '活動部', leaders: '督導 岳勳｜偉恆、允聖', sections: [
    { title: '設計五大考量', items: ['安全（場地＋活動）', '可執行性（場地配合？人員做得到？）', '趣味性與多樣性（動靜兼具）', '目的性（呼應主軸或包裝）', '天候考量及雨天備案'] },
    { title: '籌備', items: ['依大會流程與場地設計戶外活動（闖關/趣味競賽/大地/體驗/運動/團康）', '將活動撰寫成完整活動企劃供執行者參考', '與總務核對器材／道具製作與採購', '關卡測試：規則、道具、操作、安全', '規則說明橋段設計＋多次彩排', '隊輔訓時關卡說明與重點關卡試玩'] },
    { title: '現場/撤收', items: ['留意玩笑、肢體接觸分界', '活動結束立即撤關＋專人巡場（道具/水箱/膠帶/海報/垃圾清乾淨）'] }
  ]},
  { name: '行政部', leaders: '督導 子儀、Jovie｜心雅', sections: [
    { title: '行政庶務', items: ['場地方聯繫接洽窗口', '報名表單、資料統整、繳費彙整', '經費出納、單據收集（發票統編 47717413）', '保險（約50元/人）', '遊覽車承攬＋搭車名單（發車不候條款）', '小隊名單、住房分配', '手冊彙整送印、名牌印製', '報到規劃與動線', '撤營規劃＋貨卡租賃'] },
    { title: '器材組', items: ['彙整各部門器材需求清單（填報單制度）', '耗材數量核對（水/衛生紙/垃圾袋/清潔文具）', '醫護器材採購核對', '販賣部評估（品項/定價/收出納/現金保管）', '營期器材與營本部管理'] },
    { title: '宿舍組', items: ['第0天房檢（電燈/電扇/冷氣/馬桶/水龍頭/遙控器電池/每房衛生紙+垃圾袋）', '每日離宿後房檢＋電源關閉', '夜間安靜、23:30熄燈巡房', '門禁：禁入異性房間/擅自離宿', '鑰匙發放收回（保證金500/支）', '退宿整潔＋遺留物檢查', '公共區與洗手間整潔'] },
    { title: '餐食組', items: ['廠商評估接洽訂購（早60/午85/晚85）', '拿餐時段固定：早8:00/午11:30/晚17:00', '每餐便當統計表（部門×數量×取餐地點）', '餐後環境（廚餘垃圾動線）'] },
    { title: '醫護組', items: ['出隊前醫藥用品盤點（採購先與總務核對）', '初步傷病處置、傷病紀錄、送醫評估（不提供內服藥）'] }
  ]},
  { name: '課程部暨講員接待', leaders: '督導 心雅｜孜沅、苡丞', sections: [
    { title: '課程部（工作坊）', items: ['開發動態與靜態工作坊並邀請講師（教會提供奉獻與車馬費）', '講師交通/餐點/住宿需求', '材料費原則：300元內＋提評估；統一收給講師，教會不經手', '講師聯繫窗口＋進度提醒', '彙整講師器材需求', '工作坊點名（缺課即通報隊輔部）', '場地安排＋講師費簽核', '課前設備確認／課後復原關電源'] },
    { title: '講員接待', items: ['預備講員領據', '茶水、點心、休息空間', '必要時接送＋住宿安排'] }
  ]},
  { name: '媒體部', leaders: '督導 Jovie｜韋彤', sections: [
    { title: '文宣與印刷', items: ['主視覺＋各尺寸宣傳圖、投影片模板、社群模板', '營隊手冊/學員手冊排版送印、名牌設計', '立牌、區旗/區LOGO、週邊商品'] },
    { title: '社群媒體', items: ['前期：曝光/講員開箱/REELS/倒數/區長開箱', '現場：崇拜回顧文/限動/營隊快報/回顧快剪', '後期：見證分享'] },
    { title: '影像', items: ['靜態紀錄：活動拍照', '動態：每日一支當天回顧快剪＋最後一天完整回顧影片'] }
  ]},
  { name: '禱告部', leaders: '督導 仲彣｜映歡、郁庭', sections: [
    { title: '籌備', items: ['了解各單位進度，於隊輔訓/同工聚集帶領禱告', '守望禱告並將領受分享給牧者領袖', '規劃前期守望禱告/禱告邀請/禱告帶領'] },
    { title: '營期', items: ['守望代禱＋現場禱告服事', '天父的愛團隊邀請接洽（含餐食統計與茶水）', '禱告SPA（給隊輔）'] }
  ]},
  { name: '隊輔部', leaders: '督導 蓉派｜煜暄、倚語', sections: [
    { title: '籌備', items: ['隊輔訓（至少營前兩週）：異象/領袖訓練/技巧訓練/資訊傳遞', '出隊前一天確認每位隊輔聯絡上所有學員', '建立【部長與區長】【隊輔部】群組', '小隊時間設計：每日靈修（經文+引言+討論題）＋無道具團體活動', '《隊輔手冊》訓前一週付印／《傷病紀錄表》出發前兩週付印／《學員手冊》總召校稿後付印', '與各部門開會＋場勘（宿舍/小隊場地）', '器材清單提交總務'] },
    { title: '營期', items: ['集合/用餐/就寢時間傳遞＋確保準時', '活動/膳食/飲水/宿舍/場地安全確認', '聚會中建造屬靈氛圍：專注/筆記/禱告/回應', '學員動向/傷病/請假追蹤——隊輔部長隨時更新給總召', '三重角色：領袖/牧者/家人'] }
  ]}
];

function renderPlaybook() {
  const root = document.getElementById('view-root');
  const canEdit = can('manage_schedule');

  let html = `<div class="section-toolbar">
    <h2>執行攻略</h2>
    <div class="mode-switch">
      <button class="${playbookMode === 'depts' ? 'active' : ''}" data-pbmode="depts">部門職掌</button>
      <button class="${playbookMode === 'milestones' ? 'active' : ''}" data-pbmode="milestones">籌備時程管制</button>
      <button class="${playbookMode === 'planbook' ? 'active' : ''}" data-pbmode="planbook">企劃書</button>
    </div>
  </div>`;

  if (playbookMode === 'depts') {
    html += `<p class="view-caption">整合自 8 部門工作職掌文件——換屆只需更新人名，制度直接沿用。完整版見《暑期營隊執行攻略》文件。</p><div class="dept-grid">`;
    PLAYBOOK_DEPTS.forEach(d => {
      html += `<div class="dept-card"><div class="dept-card-head">
        <span class="name-edit">${esc(d.name)}</span>
        <span style="font-size:11.5px;color:var(--text-faint);align-self:center;">${esc(d.leaders)}</span></div>`;
      d.sections.forEach(sec => {
        html += `<div class="pb-section"><div class="pb-section-title">${esc(sec.title)}</div><ul class="pb-list">`;
        sec.items.forEach(item => { html += `<li>${esc(item)}</li>`; });
        html += `</ul></div>`;
      });
      html += `</div>`;
    });
    html += `</div>`;
  } else if (playbookMode === 'milestones') {
    const total = DATA.milestones.length;
    const doneCount = DATA.milestones.filter(m => m.done).length;
    html += `<p class="view-caption">T＝開營日。勾選狀態會保存，每屆開始籌備時按「全部重置」重新起算。目前進度：<b>${doneCount} / ${total}</b></p>
    <div class="section-toolbar"><span></span><div style="display:flex;gap:8px;">
      ${canEdit ? `<button class="btn" id="addMilestoneBtn">＋ 新增管制點</button>
      <button class="btn danger" id="resetMilestonesBtn">全部重置為未完成</button>` : ''}
    </div></div>
    <div class="table-wrap"><table>
      <thead><tr><th style="width:36px;"></th><th>時間</th><th>管制點</th><th>負責</th><th>完成判準</th>${canEdit ? '<th></th>' : ''}</tr></thead><tbody>`;
    DATA.milestones.forEach(m => {
      html += `<tr class="${m.done ? 'ms-done' : ''}">
        <td><input type="checkbox" data-ms-check="${m.id}" ${m.done ? 'checked' : ''}></td>
        <td class="ms-phase">${esc(m.phase)}</td>
        <td>${esc(m.title)}</td>
        <td style="color:var(--text-dim);">${esc(m.dept)}</td>
        <td style="color:var(--text-faint);font-size:12.5px;">${esc(m.criteria)}</td>
        ${canEdit ? `<td class="row-actions"><button class="btn small danger" data-del-ms="${m.id}">刪</button></td>` : ''}
      </tr>`;
    });
    html += `</tbody></table></div>`;
  } else {
    html += `<p class="view-caption">活動企劃書線上範本——${canEdit ? '直接在各段落填寫並按「儲存」，內容保存在系統裡供全部門查看。' : '你目前的角色為唯讀檢視。'}管制時間表在「籌備時程管制」子頁勾選追蹤。</p>`;
    DATA.planbook.forEach(sec => {
      html += `<div class="card" style="margin-bottom:14px;">
        <h4 class="card-title">${esc(sec.title)}</h4>
        ${canEdit
          ? `<textarea class="pb-textarea" data-pb-content="${sec.id}">${esc(sec.content)}</textarea>
             <div style="display:flex;justify-content:flex-end;margin-top:8px;"><button class="btn small primary" data-pb-save="${sec.id}">儲存本段</button></div>`
          : `<div class="pb-readonly">${nl2br(sec.content)}</div>`}
      </div>`;
    });
  }
  root.innerHTML = html;

  root.querySelectorAll('[data-pbmode]').forEach(btn => btn.addEventListener('click', () => {
    playbookMode = btn.getAttribute('data-pbmode');
    renderPlaybook();
  }));

  root.querySelectorAll('[data-ms-check]').forEach(cb => cb.addEventListener('change', async () => {
    const m = DATA.milestones.find(x => x.id === cb.getAttribute('data-ms-check'));
    m.done = cb.checked;
    logActivity(DATA, `${actorName()} 將管制點「${m.title}」標記為${m.done ? '完成' : '未完成'}`);
    await save(); renderPlaybook();
  }));

  const addMsBtn = document.getElementById('addMilestoneBtn');
  if (addMsBtn) addMsBtn.addEventListener('click', () => {
    const body = `
      <div class="field"><label>時間（例：T-5週）*</label><input type="text" id="f_ms_phase"></div>
      <div class="field"><label>管制點 *</label><input type="text" id="f_ms_title"></div>
      <div class="field"><label>負責部門</label><input type="text" id="f_ms_dept"></div>
      <div class="field"><label>完成判準</label><input type="text" id="f_ms_criteria"></div>`;
    showModal('新增管制點', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">新增</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const phase = document.getElementById('f_ms_phase').value.trim();
      const title = document.getElementById('f_ms_title').value.trim();
      if (!phase || !title) { alert('請填寫時間與管制點'); return; }
      DATA.milestones.push({ id: uid('ms'), phase, title, dept: document.getElementById('f_ms_dept').value.trim(), criteria: document.getElementById('f_ms_criteria').value.trim(), done: false });
      logActivity(DATA, `新增管制點「${title}」（${phase}）`);
      await save(); closeModal(); renderPlaybook();
    });
  });

  const resetMsBtn = document.getElementById('resetMilestonesBtn');
  if (resetMsBtn) resetMsBtn.addEventListener('click', async () => {
    if (!confirm('將所有管制點重置為未完成？（新一屆籌備開始時使用）')) return;
    DATA.milestones.forEach(m => { m.done = false; });
    logActivity(DATA, '籌備時程管制全部重置（新一屆起算）');
    await save(); renderPlaybook();
  });

  root.querySelectorAll('[data-del-ms]').forEach(btn => btn.addEventListener('click', async () => {
    const m = DATA.milestones.find(x => x.id === btn.getAttribute('data-del-ms'));
    if (!confirm(`刪除管制點「${m.title}」？`)) return;
    DATA.milestones = DATA.milestones.filter(x => x.id !== m.id);
    logActivity(DATA, `刪除管制點「${m.title}」`);
    await save(); renderPlaybook();
  }));

  root.querySelectorAll('[data-pb-save]').forEach(btn => btn.addEventListener('click', async () => {
    const sec = DATA.planbook.find(x => x.id === btn.getAttribute('data-pb-save'));
    sec.content = root.querySelector(`[data-pb-content="${sec.id}"]`).value;
    logActivity(DATA, `${actorName()} 更新企劃書「${sec.title}」段落`);
    await save();
    btn.textContent = '已儲存 ✓';
    setTimeout(() => { btn.textContent = '儲存本段'; }, 1500);
  }));
}

/* ================= 動態紀錄 ================= */
function renderLog() {
  const root = document.getElementById('view-root');
  let html = `<div class="section-toolbar"><h2>動態紀錄</h2><button class="btn danger" id="resetBtn">重置為初始測試資料</button></div>
    <div class="card"><div class="log-list">`;
  if (!DATA.activityLog.length) html += `<div class="empty-hint">尚無紀錄</div>`;
  DATA.activityLog.forEach(l => { html += `<div class="log-item"><span class="t">${esc(l.ts)}</span><span class="m">${esc(l.text)}${l.actor && !l.text.includes(l.actor) ? `<span class="who">　— ${esc(l.actor)}</span>` : ''}</span></div>`; });
  html += `</div></div>`;
  root.innerHTML = html;

  document.getElementById('resetBtn').addEventListener('click', async () => {
    const warning = Cloud.isEnabled()
      ? '確定要清空雲端資料庫，重置回初始種子資料嗎？\n\n⚠️ 這會影響所有使用這個系統的同工，且無法復原。'
      : '確定要清空所有測試資料，重置回初始種子資料嗎？此動作無法復原。';
    if (!confirm(warning)) return;
    try {
      DATA = await resetDataAsync();
      migrateRoleCaps();
      if (Cloud.isEnabled()) {
        /* 雲端模式：身份來自登入，重新把自己的帳號併回 DATA */
        if (CLOUD_ACCOUNT) applyCloudIdentity(CLOUD_ACCOUNT);
      } else {
        currentAccountId = DATA.accounts[0].id;
        renderRoleSelect();
      }
      renderBell();
      renderView();
    } catch (e) {
      alert('重置失敗：' + (e.message || e));
    }
  });
}

/* ================= 路由與身份切換 ================= */

/* ================= 學員名冊 =================
   大型營隊的學員資料通常先在報名表（Google 表單／Excel）收齊，
   所以這頁的重點是：從試算表整批貼上匯入、補齊聯絡與醫療資訊、匯出給各部門。
   欄位對應 db/schema.sql 的 campers 表（grade/phone/emergency_contact/medical_notes/check_in_status）。 */
const CHECKIN_LABELS = { pending: '未報到', checked_in: '已報到', leave: '請假／離營' };
let camperSearchTerm = '';
let camperFilter = 'all';

function parseGender(v) {
  const t = String(v || '').trim().toUpperCase();
  if (['M', '男', '男生', 'MALE', 'BOY', '1'].includes(t)) return 'M';
  if (['F', '女', '女生', 'FEMALE', 'GIRL', '2', '0'].includes(t)) return 'F';
  return null;
}

/* 試算表複製出來是 Tab 分隔；CSV 用逗號。支援雙引號包住含逗號的欄位。 */
function parseTable(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes('\t') ? '\t' : ',';
  return lines.map(line => {
    if (sep === '\t') return line.split('\t').map(x => x.trim());
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    out.push(cur.trim()); return out;
  });
}

const CAMPER_COLS = [
  { key: 'name', label: '姓名', alias: ['姓名', '名字', 'name', '學員姓名'] },
  { key: 'gender', label: '性別', alias: ['性別', 'gender', 'sex'] },
  { key: 'grade', label: '年級', alias: ['年級', 'grade', '學校年級', '就讀年級'] },
  { key: 'phone', label: '電話', alias: ['電話', '手機', 'phone', '學員電話', '聯絡電話'] },
  { key: 'emergencyContact', label: '緊急聯絡人', alias: ['緊急聯絡人', '家長', '家長電話', '緊急聯絡', '監護人'] },
  { key: 'medicalNotes', label: '醫療／飲食備註', alias: ['醫療', '過敏', '飲食', '備註', '特殊需求', '醫療飲食備註', '醫療／飲食備註'] }
];

function csvCell(v) { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }
function downloadCsv(filename, rows) {
  const blob = new Blob(['﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function renderCampers() {
  const root = document.getElementById('view-root');
  const canManage = can('manage_squads');
  let list = DATA.campers.slice();
  if (camperSearchTerm) list = list.filter(c => (c.name + (c.grade || '') + (c.phone || '')).includes(camperSearchTerm));
  if (camperFilter === 'nosquad') list = list.filter(c => !c.squadId);
  if (camperFilter === 'noroom') list = list.filter(c => !c.roomId);
  if (camperFilter === 'medical') list = list.filter(c => (c.medicalNotes || '').trim());
  if (camperFilter in CHECKIN_LABELS) list = list.filter(c => (c.checkIn || 'pending') === camperFilter);

  const all = DATA.campers;
  const male = all.filter(c => c.gender === 'M').length;
  const stat = (n, label) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`;

  let html = `<div class="section-toolbar">
    <h2>學員名冊（${list.length} / ${all.length}）</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn" id="exportCampersBtn">⇩ 匯出 CSV</button>
      ${canManage ? `<button class="btn" id="importCampersBtn">⇪ 從試算表匯入</button>
      <button class="btn primary" id="addCamperRosterBtn">＋ 新增學員</button>` : ''}
    </div></div>`;
  if (!canManage) html += `<div class="locked-note">你目前的角色沒有「${CAPS.manage_squads}」能力，此為唯讀畫面。</div>`;
  html += `<div class="stat-row">
    ${stat(all.length, '學員總數')}${stat(male + ' / ' + (all.length - male), '男 / 女')}
    ${stat(all.filter(c => c.squadId).length, '已分隊')}${stat(all.filter(c => c.roomId).length, '已分房')}
    ${stat(all.filter(c => c.checkIn === 'checked_in').length, '已報到')}${stat(all.filter(c => (c.medicalNotes || '').trim()).length, '有醫療／飲食需求')}
  </div>
  <div class="section-toolbar">
    <input type="text" id="camperSearch" placeholder="搜尋姓名、年級、電話..." value="${esc(camperSearchTerm)}" style="min-width:200px;">
    <select id="camperFilter">
      ${[['all', '全部學員'], ['nosquad', '尚未分隊'], ['noroom', '尚未分房'], ['medical', '有醫療／飲食需求'], ['pending', '未報到'], ['checked_in', '已報到'], ['leave', '請假／離營']]
        .map(([v, l]) => `<option value="${v}" ${camperFilter === v ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
  </div>
  <div class="table-wrap"><table>
    <thead><tr><th>姓名</th><th>性別</th><th>年級</th><th>小隊</th><th>寢室</th><th>報到</th><th>電話／緊急聯絡</th><th>醫療／飲食備註</th>${canManage ? '<th></th>' : ''}</tr></thead><tbody>`;
  if (!list.length) html += `<tr><td colspan="9"><div class="empty-hint">${all.length ? '沒有符合條件的學員' : '還沒有學員。可以從報名試算表整批匯入。'}</div></td></tr>`;
  list.forEach(c => {
    const q = getSquad(c.squadId), r = getRoom(c.roomId), ci = c.checkIn || 'pending';
    html += `<tr>
      <td><strong>${esc(c.name)}</strong></td>
      <td>${genderLabel(c.gender)}</td>
      <td>${esc(c.grade || '')}</td>
      <td>${q ? esc(squadLabel(q)) : '<span class="muted">未分隊</span>'}</td>
      <td>${r ? esc(r.name) : '<span class="muted">未分房</span>'}</td>
      <td>${canManage ? `<select data-checkin="${c.id}" class="ci-${ci}">${Object.entries(CHECKIN_LABELS).map(([v, l]) => `<option value="${v}" ${ci === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="ci-tag ci-${ci}">${CHECKIN_LABELS[ci]}</span>`}</td>
      <td class="mono-cell">${esc(c.phone || '')}${c.emergencyContact ? '<br><span class="muted">緊急：' + esc(c.emergencyContact) + '</span>' : ''}</td>
      <td>${c.medicalNotes ? `<span class="med-note">${esc(c.medicalNotes)}</span>` : ''}</td>
      ${canManage ? `<td><button class="btn small" data-edit-camper="${c.id}">編輯</button></td>` : ''}
    </tr>`;
  });
  html += `</tbody></table></div>`;
  root.innerHTML = html;

  document.getElementById('camperSearch').addEventListener('input', e => {
    camperSearchTerm = e.target.value.trim(); renderCampers();
    const el = document.getElementById('camperSearch'); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  });
  document.getElementById('camperFilter').addEventListener('change', e => { camperFilter = e.target.value; renderCampers(); });

  document.getElementById('exportCampersBtn').addEventListener('click', () => {
    const rows = [['姓名', '性別', '年級', '小隊', '寢室', '報到', '電話', '緊急聯絡人', '醫療／飲食備註']];
    list.forEach(c => { const q = getSquad(c.squadId), r = getRoom(c.roomId);
      rows.push([c.name, genderLabel(c.gender), c.grade || '', q ? squadLabel(q) : '', r ? r.name : '', CHECKIN_LABELS[c.checkIn || 'pending'], c.phone || '', c.emergencyContact || '', c.medicalNotes || '']); });
    downloadCsv(`學員名冊_${new Date().toISOString().slice(0, 10)}.csv`, rows);
  });

  if (!canManage) return;

  root.querySelectorAll('[data-checkin]').forEach(sel => sel.addEventListener('change', async () => {
    const c = getCamper(sel.getAttribute('data-checkin')); c.checkIn = sel.value;
    logActivity(DATA, `學員「${c.name}」報到狀態改為「${CHECKIN_LABELS[c.checkIn]}」`);
    await save(); renderCampers();
  }));

  const openEditor = c => {
    const isNew = !c; c = c || { gender: 'M' };
    const body = `
      <div class="field"><label>姓名 *</label><input type="text" id="f_c_name" value="${esc(c.name || '')}"></div>
      <div class="field-row">
        <div class="field"><label>性別</label><select id="f_c_gender"><option value="M" ${c.gender === 'M' ? 'selected' : ''}>男</option><option value="F" ${c.gender === 'F' ? 'selected' : ''}>女</option></select></div>
        <div class="field"><label>年級</label><input type="text" id="f_c_grade" value="${esc(c.grade || '')}" placeholder="例：國二"></div>
      </div>
      <div class="field"><label>學員電話</label><input type="tel" id="f_c_phone" value="${esc(c.phone || '')}"></div>
      <div class="field"><label>緊急聯絡人（姓名／關係／電話）</label><input type="text" id="f_c_emg" value="${esc(c.emergencyContact || '')}" placeholder="例：王媽媽 0912-345-678"></div>
      <div class="field"><label>醫療／飲食備註</label><textarea id="f_c_med" rows="3" placeholder="過敏、用藥、素食、特殊需求">${esc(c.medicalNotes || '')}</textarea></div>
      ${!isNew ? `<p class="hint-text">小隊與寢室請到「小隊管理」「寢室管理」拖拉調整。</p>` : ''}`;
    showModal(isNew ? '新增學員' : '編輯學員', body,
      `${!isNew ? '<button class="btn danger" id="delBtn">刪除學員</button>' : ''}<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isNew ? '新增' : '儲存'}</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    if (!isNew) document.getElementById('delBtn').addEventListener('click', async () => {
      if (!confirm(`確定刪除學員「${c.name}」？點名與分房紀錄會一起移除。`)) return;
      DATA.campers = DATA.campers.filter(x => x.id !== c.id);
      logActivity(DATA, `刪除學員「${c.name}」`);
      await save(); closeModal(); renderCampers();
    });
    document.getElementById('submitBtn').addEventListener('click', async () => {
      const name = document.getElementById('f_c_name').value.trim();
      if (!name) { alert('請輸入姓名'); return; }
      const gender = document.getElementById('f_c_gender').value;
      if (!isNew && c.roomId && gender !== c.gender) {
        if (!confirm('改了性別，但這位學員已分房。系統會把他移出寢室，請之後重新分房。確定嗎？')) return;
        c.roomId = null;
      }
      Object.assign(c, { name, gender,
        grade: document.getElementById('f_c_grade').value.trim(),
        phone: document.getElementById('f_c_phone').value.trim(),
        emergencyContact: document.getElementById('f_c_emg').value.trim(),
        medicalNotes: document.getElementById('f_c_med').value.trim() });
      if (isNew) { c.id = uid('c'); c.squadId = null; c.roomId = null; c.checkIn = 'pending'; DATA.campers.push(c); }
      logActivity(DATA, `${isNew ? '新增' : '更新'}學員「${name}」資料`);
      await save(); closeModal(); renderCampers();
    });
  };
  document.getElementById('addCamperRosterBtn').addEventListener('click', () => openEditor(null));
  root.querySelectorAll('[data-edit-camper]').forEach(b => b.addEventListener('click', () => openEditor(getCamper(b.getAttribute('data-edit-camper')))));

  document.getElementById('importCampersBtn').addEventListener('click', () => {
    const body = `
      <p class="hint-text" style="margin-top:0;">在報名試算表（Google 試算表／Excel）選取資料，<b>連同第一列標題</b>一起複製，貼到下面。</p>
      <p class="hint-text">認得的標題：${CAMPER_COLS.map(c => c.label).join('、')}。「姓名」「性別」必填，其他可省略；欄位順序不拘。</p>
      <div class="field"><textarea id="f_import" rows="9" placeholder="姓名	性別	年級	電話	緊急聯絡人	醫療／飲食備註&#10;王小明	男	國二	0912…	王媽媽 0933…	花生過敏"></textarea></div>
      <div class="field"><label class="checkbox-chip" style="display:inline-flex;"><input type="checkbox" id="f_skipdup" checked>略過名冊裡已經有的同名學員</label></div>
      <div id="importPreview" class="hint-text"></div>`;
    showModal('⇪ 從試算表匯入學員', body, `<button class="btn" id="cancelBtn">取消</button><button class="btn" id="previewBtn">預覽</button><button class="btn primary" id="submitBtn" disabled>匯入</button>`);
    document.querySelector('.modal').style.maxWidth = '640px';
    let parsed = null;
    const preview = () => {
      const rows = parseTable(document.getElementById('f_import').value);
      const box = document.getElementById('importPreview'); const btn = document.getElementById('submitBtn');
      parsed = null; btn.disabled = true;
      if (rows.length < 2) { box.innerHTML = '請貼上至少兩列（標題＋一位學員）。'; return; }
      const head = rows[0].map(h => h.replace(/\s/g, '').toLowerCase());
      const idx = {};
      /* 先配完全相同的標題，再配「包含」的；一欄只配一次，免得「家長電話」同時被當成學員電話 */
      const taken = new Set();
      CAMPER_COLS.forEach(col => { const i = head.findIndex((h, j) => !taken.has(j) && col.alias.some(a => h === a.toLowerCase())); if (i >= 0) { idx[col.key] = i; taken.add(i); } });
      CAMPER_COLS.forEach(col => { if (idx[col.key] != null) return; const i = head.findIndex((h, j) => !taken.has(j) && col.alias.some(a => h.includes(a.toLowerCase()))); if (i >= 0) { idx[col.key] = i; taken.add(i); } });
      if (idx.name == null || idx.gender == null) { box.innerHTML = '<span class="err">找不到「姓名」或「性別」欄。請確認第一列是標題。</span>'; return; }
      const existing = new Set(DATA.campers.map(c => c.name));
      const skipDup = document.getElementById('f_skipdup').checked;
      const ok = [], bad = [], dup = [];
      rows.slice(1).forEach((r, n) => {
        const get = k => idx[k] != null ? (r[idx[k]] || '').trim() : '';
        const name = get('name'); const g = parseGender(get('gender'));
        if (!name) return;
        if (!g) { bad.push(`第 ${n + 2} 列「${name}」性別無法辨識（${get('gender') || '空白'}）`); return; }
        if (skipDup && existing.has(name)) { dup.push(name); return; }
        ok.push({ name, gender: g, grade: get('grade'), phone: get('phone'), emergencyContact: get('emergencyContact'), medicalNotes: get('medicalNotes') });
      });
      parsed = ok;
      box.innerHTML = `可匯入 <b>${ok.length}</b> 位（男 ${ok.filter(x => x.gender === 'M').length}、女 ${ok.filter(x => x.gender === 'F').length}）` +
        `；對應到的欄位：${CAMPER_COLS.filter(c => idx[c.key] != null).map(c => c.label).join('、')}` +
        (dup.length ? `<br>略過同名 ${dup.length} 位：${esc(dup.slice(0, 10).join('、'))}${dup.length > 10 ? '…' : ''}` : '') +
        (bad.length ? `<br><span class="err">${bad.length} 列有問題，不會匯入：<br>${esc(bad.slice(0, 8).join('\n')).replace(/\n/g, '<br>')}</span>` : '');
      btn.disabled = !ok.length;
    };
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    document.getElementById('previewBtn').addEventListener('click', preview);
    document.getElementById('f_import').addEventListener('input', () => { parsed = null; document.getElementById('submitBtn').disabled = true; });
    document.getElementById('submitBtn').addEventListener('click', async () => {
      if (!parsed || !parsed.length) return;
      parsed.forEach(c => DATA.campers.push({ id: uid('c'), squadId: null, roomId: null, checkIn: 'pending', ...c }));
      logActivity(DATA, `從試算表匯入 ${parsed.length} 位學員`);
      await save(); closeModal(); camperFilter = 'all'; renderCampers();
    });
  });
}

/* ================= 籌備進度（各部門籌備／執行項目、甘特圖、提醒、總召總覽） =================
   權限：有「管理全部籌備項目」能力的人（總召）可以改全部；其他人只能改自己所屬部門的項目。
   資料庫端 prep_tasks 的 RLS 也是同一條規則（in_my_department）。 */
const TASK_STATUS = { todo: '未開始', doing: '進行中', done: '已完成', blocked: '卡住了' };
const TASK_PHASE = { prep: '籌備', exec: '營期執行' };
let taskMode = 'overview';
let taskDeptFilter = 'all';
let taskPhaseFilter = 'all';

function campInfo() { return (DATA.campSessions && DATA.campSessions[0]) || { id: 'current', name: '青少年營隊', startDate: '', endDate: '' }; }
function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
function fmtMD(iso) { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${+m}/${+d}`; }
function canEditTask(t) { return can('manage_tasks') || (!!t.deptId && myDeptIds().has(t.deptId)); }
function canAddTask() { return can('manage_tasks') || myDeptIds().size > 0; }
function taskOverdue(t) { return t.status !== 'done' && t.dueDate && t.dueDate < todayIso(); }
function taskDeptName(t) { const d = getDept(t.deptId); return d ? d.name : '未指定部門'; }

/* 我的提醒：負責人是我，或沒指定負責人但屬於我的部門；在「到期前 N 天」內或已逾期 */
function myReminders() {
  const me = myStaff(); const mine = myDeptIds(); const today = todayIso();
  return (DATA.prepTasks || []).filter(t => {
    if (t.status === 'done' || !t.dueDate) return false;
    const isMine = (me && t.ownerStaffId === me.id) || (!t.ownerStaffId && t.deptId && mine.has(t.deptId));
    if (!isMine) return false;
    return daysBetween(today, t.dueDate) <= (t.remindDays == null ? 3 : t.remindDays);
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

function renderReminders() {
  const bar = document.getElementById('reminderBar'); const badge = document.getElementById('taskBadge');
  if (!bar || !DATA || !DATA.prepTasks) return;
  const list = myReminders();
  const overdueAll = can('manage_tasks') ? DATA.prepTasks.filter(taskOverdue).length : 0;
  const n = list.length;
  if (badge) { badge.hidden = !(n || overdueAll); badge.textContent = n || overdueAll; }
  if ((!n && !overdueAll) || currentView === 'tasks') { bar.hidden = true; return; }
  const today = todayIso();
  const first = list[0];
  let msg = '';
  if (n) {
    const d = daysBetween(today, first.dueDate);
    msg = `你有 <b>${n}</b> 項籌備工作要注意：「${esc(first.title)}」${d < 0 ? `已逾期 ${-d} 天` : d === 0 ? '今天到期' : `${d} 天後到期`}${n > 1 ? `，還有另外 ${n - 1} 項` : ''}。`;
  }
  if (overdueAll) msg += `${msg ? ' ' : ''}全營隊共有 <b>${overdueAll}</b> 項逾期。`;
  bar.innerHTML = `<span>⏰ ${msg}</span><button class="btn small" id="reminderGo">查看</button>`;
  bar.hidden = false;
  document.getElementById('reminderGo').addEventListener('click', () => switchView('tasks', n ? 'mine' : 'overview'));
}

function switchView(view, mode) {
  if (mode) { if (view === 'tasks') taskMode = mode; }
  currentView = view;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-view') === view));
  renderView();
  window.scrollTo(0, 0);
}

function visibleTasks() {
  let list = (DATA.prepTasks || []).slice();
  if (taskDeptFilter === 'mine') { const mine = myDeptIds(); list = list.filter(t => mine.has(t.deptId)); }
  else if (taskDeptFilter !== 'all') list = list.filter(t => (t.deptId || 'none') === taskDeptFilter);
  if (taskPhaseFilter !== 'all') list = list.filter(t => t.phase === taskPhaseFilter);
  return list;
}

function taskRowHtml(t, showDept) {
  const today = todayIso(); const owner = getStaff(t.ownerStaffId);
  const d = t.dueDate ? daysBetween(today, t.dueDate) : null;
  const when = !t.dueDate ? '未訂期限' : t.status === 'done' ? `${fmtMD(t.dueDate)} 完成` :
    d < 0 ? `<span class="err">逾期 ${-d} 天</span>` : d === 0 ? '<span class="warn-t">今天到期</span>' : `${fmtMD(t.dueDate)}（${d} 天後）`;
  return `<div class="task-row st-${t.status}" data-task="${t.id}">
    <span class="task-dot"></span>
    <div class="task-main"><div class="task-title">${esc(t.title)}</div>
      <div class="task-meta">${showDept ? esc(taskDeptName(t)) + '・' : ''}${TASK_PHASE[t.phase] || ''}${owner ? '・' + esc(owner.name) : ''}・${TASK_STATUS[t.status]}</div></div>
    <div class="task-when">${when}</div></div>`;
}

function renderTasks() {
  const root = document.getElementById('view-root');
  const camp = campInfo(); const today = todayIso();
  const all = DATA.prepTasks || [];
  const countdown = camp.startDate ? daysBetween(today, camp.startDate) : null;

  let html = `<div class="section-toolbar">
    <h2>籌備進度</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn" id="icsBtn" title="下載後用手機或 Google 日曆開啟，到期前會跳提醒">📅 加入我的行事曆</button>
      ${can('manage_schedule') ? '<button class="btn" id="campDateBtn">營隊日期</button>' : ''}
      ${can('manage_tasks') ? '<button class="btn" id="fromMsBtn">從籌備管制點產生</button>' : ''}
      ${canAddTask() ? '<button class="btn primary" id="addTaskBtn">＋ 新增項目</button>' : ''}
    </div></div>
  <div class="camp-banner">${camp.startDate
      ? `<b>${esc(camp.name)}</b>　${fmtMD(camp.startDate)}${camp.endDate ? '–' + fmtMD(camp.endDate) : ''}　<span class="countdown">${countdown > 0 ? `倒數 ${countdown} 天` : countdown >= -((camp.endDate ? daysBetween(camp.startDate, camp.endDate) : 0)) ? '營隊進行中' : '營隊已結束'}</span>`
      : `還沒設定營隊日期${can('manage_schedule') ? '，按右上「營隊日期」設定後，甘特圖會標出營期並倒數。' : '。'}`}</div>
  <div class="mode-switch" style="margin-bottom:14px;">
    <button class="${taskMode === 'overview' ? 'active' : ''}" data-tmode="overview">總覽</button>
    <button class="${taskMode === 'gantt' ? 'active' : ''}" data-tmode="gantt">甘特圖</button>
    <button class="${taskMode === 'mine' ? 'active' : ''}" data-tmode="mine">我的提醒${myReminders().length ? `（${myReminders().length}）` : ''}</button>
  </div>`;

  if (taskMode === 'overview') {
    const done = all.filter(t => t.status === 'done').length;
    const overdue = all.filter(taskOverdue);
    const soon = all.filter(t => t.status !== 'done' && t.dueDate && t.dueDate >= today && daysBetween(today, t.dueDate) <= 14)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const blocked = all.filter(t => t.status === 'blocked');
    const stat = (n, label, cls) => `<div class="stat ${cls || ''}"><b>${n}</b><span>${label}</span></div>`;
    html += `<div class="stat-row">
      ${stat(all.length ? Math.round(done / all.length * 100) + '%' : '—', `完成率（${done}/${all.length}）`)}
      ${stat(overdue.length, '逾期', overdue.length ? 'bad' : '')}${stat(soon.length, '14 天內到期', soon.length ? 'warnc' : '')}
      ${stat(blocked.length, '卡住了', blocked.length ? 'bad' : '')}</div>`;

    /* 各部門進度：總召一眼看出哪個部門落後 */
    const groups = [...DATA.departments.map(d => ({ id: d.id, name: d.name })), { id: null, name: '未指定部門' }]
      .map(g => ({ ...g, tasks: all.filter(t => (t.deptId || null) === g.id) })).filter(g => g.tasks.length);
    html += `<h3 class="sub-h">各部門進度</h3><div class="dept-progress">`;
    if (!groups.length) html += `<div class="empty-hint">還沒有任何籌備項目。${canAddTask() ? '按「＋ 新增項目」開始，或由總召從籌備管制點一次產生。' : ''}</div>`;
    groups.forEach(g => {
      const n = g.tasks.length, dn = g.tasks.filter(t => t.status === 'done').length;
      const od = g.tasks.filter(taskOverdue).length, bl = g.tasks.filter(t => t.status === 'blocked').length;
      const next = g.tasks.filter(t => t.status !== 'done' && t.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      html += `<div class="dp-row" data-dept-jump="${g.id || 'none'}">
        <div class="dp-name">${esc(g.name)}</div>
        <div class="dp-bar"><span style="width:${Math.round(dn / n * 100)}%"></span></div>
        <div class="dp-num">${dn}/${n}</div>
        <div class="dp-flags">${od ? `<span class="pill-bad">逾期 ${od}</span>` : ''}${bl ? `<span class="pill-bad">卡住 ${bl}</span>` : ''}</div>
        <div class="dp-next">${next ? `下一個：${esc(next.title)}（${fmtMD(next.dueDate)}）` : '<span class="muted">沒有待辦</span>'}</div>
      </div>`;
    });
    html += `</div>`;
    if (overdue.length || blocked.length) {
      html += `<h3 class="sub-h">需要關心</h3><div class="task-list">${[...overdue, ...blocked.filter(t => !overdue.includes(t))].map(t => taskRowHtml(t, true)).join('')}</div>`;
    }
    html += `<h3 class="sub-h">14 天內到期</h3><div class="task-list">${soon.map(t => taskRowHtml(t, true)).join('') || '<div class="empty-hint">沒有</div>'}</div>`;
  }

  if (taskMode === 'mine') {
    const rem = myReminders();
    const me = myStaff(); const mine = myDeptIds();
    const myAll = all.filter(t => t.status !== 'done' && ((me && t.ownerStaffId === me.id) || (t.deptId && mine.has(t.deptId))))
      .sort((a, b) => (a.dueDate || '9').localeCompare(b.dueDate || '9'));
    if (!me) html += `<div class="locked-note">你的帳號還沒有連到同工資料，所以系統不知道哪些項目是你的。請總召在「角色與帳號」把帳號連到你的同工名字。</div>`;
    html += `<h3 class="sub-h">現在要注意（${rem.length}）</h3><div class="task-list">${rem.map(t => taskRowHtml(t, true)).join('') || '<div class="empty-hint">目前沒有快到期的項目 👍</div>'}</div>
      <h3 class="sub-h">我和我部門所有未完成的項目（${myAll.length}）</h3><div class="task-list">${myAll.map(t => taskRowHtml(t, true)).join('') || '<div class="empty-hint">沒有</div>'}</div>
      <p class="hint-text">提醒規則：每個項目可以設「到期前幾天提醒」（預設 3 天）。打開系統時上方會出現提醒；想在手機上收到通知，按「📅 加入我的行事曆」，用手機行事曆開啟下載的檔案，到期前會自動跳通知。</p>`;
  }

  if (taskMode === 'gantt') {
    const deptOpts = [['all', '全部部門'], ['mine', '我的部門'], ...DATA.departments.map(d => [d.id, d.name]), ['none', '未指定部門']];
    html += `<div class="section-toolbar">
      <select id="taskDeptFilter">${deptOpts.map(([v, l]) => `<option value="${v}" ${taskDeptFilter === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select id="taskPhaseFilter">${[['all', '籌備＋執行'], ['prep', '只看籌備'], ['exec', '只看營期執行']].map(([v, l]) => `<option value="${v}" ${taskPhaseFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>`;
    html += ganttHtml(visibleTasks(), camp);
  }
  root.innerHTML = html;

  root.querySelectorAll('[data-tmode]').forEach(b => b.addEventListener('click', () => { taskMode = b.getAttribute('data-tmode'); renderTasks(); }));
  root.querySelectorAll('[data-task]').forEach(el => el.addEventListener('click', () => openTaskEditor(DATA.prepTasks.find(t => t.id === el.getAttribute('data-task')))));
  root.querySelectorAll('[data-dept-jump]').forEach(el => el.addEventListener('click', () => { taskDeptFilter = el.getAttribute('data-dept-jump'); taskMode = 'gantt'; renderTasks(); }));
  const f1 = document.getElementById('taskDeptFilter'); if (f1) f1.addEventListener('change', e => { taskDeptFilter = e.target.value; renderTasks(); });
  const f2 = document.getElementById('taskPhaseFilter'); if (f2) f2.addEventListener('change', e => { taskPhaseFilter = e.target.value; renderTasks(); });
  const add = document.getElementById('addTaskBtn'); if (add) add.addEventListener('click', () => openTaskEditor(null));
  document.getElementById('icsBtn').addEventListener('click', exportTasksIcs);
  const cd = document.getElementById('campDateBtn'); if (cd) cd.addEventListener('click', openCampDateEditor);
  const fm = document.getElementById('fromMsBtn'); if (fm) fm.addEventListener('click', tasksFromMilestones);
}

/* 甘特圖：依部門分組，每列一個項目；橫軸是日期，標出今天與營期 */
function ganttHtml(list, camp) {
  const dated = list.filter(t => t.startDate || t.dueDate);
  const undated = list.filter(t => !t.startDate && !t.dueDate);
  if (!dated.length) return `<div class="empty-hint">這個篩選條件下沒有排定日期的項目。</div>` + (undated.length ? `<h3 class="sub-h">未排日期</h3><div class="task-list">${undated.map(t => taskRowHtml(t, true)).join('')}</div>` : '');
  const today = todayIso();
  const pts = dated.flatMap(t => [t.startDate || t.dueDate, t.dueDate || t.startDate]).concat([today]);
  if (camp.startDate) pts.push(camp.startDate, camp.endDate || camp.startDate);
  pts.sort();
  const min = addDays(pts[0], -3), max = addDays(pts[pts.length - 1], 4);
  const span = daysBetween(min, max) + 1;
  const ppd = span > 240 ? 4 : span > 120 ? 7 : span > 60 ? 12 : 20;   // 每天幾像素
  const width = span * ppd;
  const x = iso => daysBetween(min, iso) * ppd;

  /* 月份與週的刻度 */
  let ticks = '';
  for (let i = 0; i < span; i++) {
    const iso = addDays(min, i); const d = new Date(iso + 'T00:00:00');
    if (d.getDate() === 1 || i === 0) ticks += `<span class="g-month" style="left:${i * ppd}px">${d.getMonth() + 1} 月</span>`;
    if (d.getDay() === 1) ticks += `<span class="g-week" style="left:${i * ppd}px">${ppd >= 12 ? fmtMD(iso) : ''}</span>`;
  }
  const overlays = `<div class="g-today" style="left:${x(today)}px" title="今天"></div>` +
    (camp.startDate ? `<div class="g-camp" style="left:${x(camp.startDate)}px;width:${(daysBetween(camp.startDate, camp.endDate || camp.startDate) + 1) * ppd}px" title="營期"></div>` : '');

  const groups = [...DATA.departments.map(d => ({ id: d.id, name: d.name })), { id: null, name: '未指定部門' }]
    .map(g => ({ ...g, tasks: dated.filter(t => (t.deptId || null) === g.id).sort((a, b) => (a.startDate || a.dueDate).localeCompare(b.startDate || b.dueDate)) }))
    .filter(g => g.tasks.length);

  let rows = '';
  groups.forEach(g => {
    rows += `<div class="g-row g-group"><div class="g-label">${esc(g.name)}</div><div class="g-track" style="width:${width}px">${overlays}</div></div>`;
    g.tasks.forEach(t => {
      const s = t.startDate || t.dueDate, e = t.dueDate || t.startDate;
      const left = x(s), w = Math.max(ppd, (daysBetween(s, e) + 1) * ppd);
      const cls = taskOverdue(t) ? 'overdue' : t.status;
      const owner = getStaff(t.ownerStaffId);
      rows += `<div class="g-row"><div class="g-label" data-task="${t.id}" title="${esc(t.title)}">${esc(t.title)}<small>${owner ? esc(owner.name) : ''}</small></div>
        <div class="g-track" style="width:${width}px">${overlays}
          <div class="g-bar b-${cls}" data-task="${t.id}" style="left:${left}px;width:${w}px" title="${esc(t.title)}｜${fmtMD(s)}–${fmtMD(e)}｜${TASK_STATUS[t.status]}">
            <span>${w > 60 ? esc(t.title) : ''}</span></div></div></div>`;
    });
  });
  return `<div class="g-legend"><span class="lg b-todo"></span>未開始<span class="lg b-doing"></span>進行中<span class="lg b-done"></span>已完成<span class="lg b-blocked"></span>卡住了<span class="lg b-overdue"></span>逾期<span class="lg g-today-lg"></span>今天${camp.startDate ? '<span class="lg g-camp-lg"></span>營期' : ''}</div>
    <div class="gantt"><div class="g-row g-head"><div class="g-label"></div><div class="g-track" style="width:${width}px">${ticks}${overlays}</div></div>${rows}</div>
    ${undated.length ? `<h3 class="sub-h">未排日期（${undated.length}）</h3><div class="task-list">${undated.map(t => taskRowHtml(t, true)).join('')}</div>` : ''}
    <p class="hint-text">點項目可以編輯。手機上甘特圖可以左右滑動。</p>`;
}

function openTaskEditor(t) {
  const isNew = !t;
  if (!isNew && !canEditTask(t)) {
    const owner = getStaff(t.ownerStaffId);
    showModal(t.title, `<p class="hint-text" style="margin-top:0;">${esc(taskDeptName(t))}・${TASK_PHASE[t.phase]}・${TASK_STATUS[t.status]}</p>
      <p>期間：${fmtMD(t.startDate) || '—'} ～ ${fmtMD(t.dueDate) || '—'}<br>負責人：${owner ? esc(owner.name) : '未指定'}</p>
      ${t.notes ? `<p style="white-space:pre-wrap;">${esc(t.notes)}</p>` : ''}<p class="hint-text">這不是你部門的項目，只能檢視。</p>`,
      `<button class="btn" id="cancelBtn">關閉</button>`);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    return;
  }
  const mine = myDeptIds();
  const depts = can('manage_tasks') ? DATA.departments : DATA.departments.filter(d => mine.has(d.id));
  t = t || { title: '', deptId: depts[0] ? depts[0].id : null, phase: 'prep', startDate: todayIso(), dueDate: addDays(todayIso(), 14), ownerStaffId: null, status: 'todo', notes: '', remindDays: 3 };
  const staffOpts = DATA.staff.slice().sort((a, b) => {
    const ia = a.assignments.some(x => x.deptId === t.deptId) ? 0 : 1, ib = b.assignments.some(x => x.deptId === t.deptId) ? 0 : 1;
    return ia - ib || a.name.localeCompare(b.name, 'zh-Hant');
  });
  const body = `
    <div class="field"><label>項目名稱 *</label><input type="text" id="f_t_title" value="${esc(t.title)}" placeholder="例：遊戲關卡設計定稿"></div>
    <div class="field-row">
      <div class="field"><label>部門</label><select id="f_t_dept">${can('manage_tasks') ? `<option value="">（未指定）</option>` : ''}${depts.map(d => `<option value="${d.id}" ${t.deptId === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
      <div class="field"><label>階段</label><select id="f_t_phase">${Object.entries(TASK_PHASE).map(([v, l]) => `<option value="${v}" ${t.phase === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="field-row">
      <div class="field"><label>開始</label><input type="date" id="f_t_start" value="${esc(t.startDate || '')}"></div>
      <div class="field"><label>到期</label><input type="date" id="f_t_due" value="${esc(t.dueDate || '')}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>負責人</label><select id="f_t_owner"><option value="">（部門全體）</option>${staffOpts.map(s => `<option value="${s.id}" ${t.ownerStaffId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="field"><label>狀態</label><select id="f_t_status">${Object.entries(TASK_STATUS).map(([v, l]) => `<option value="${v}" ${t.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>到期前幾天提醒</label><select id="f_t_remind">${[0, 1, 2, 3, 5, 7, 14].map(n => `<option value="${n}" ${(t.remindDays == null ? 3 : t.remindDays) === n ? 'selected' : ''}>${n === 0 ? '到期當天' : n + ' 天前'}</option>`).join('')}</select></div>
    <div class="field"><label>備註</label><textarea id="f_t_notes" rows="3" placeholder="完成標準、要找誰、相關連結">${esc(t.notes || '')}</textarea></div>`;
  showModal(isNew ? '新增籌備項目' : '編輯籌備項目', body,
    `${!isNew ? '<button class="btn danger" id="delBtn">刪除</button>' : ''}<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isNew ? '新增' : '儲存'}</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  if (!isNew) document.getElementById('delBtn').addEventListener('click', async () => {
    if (!confirm(`確定刪除「${t.title}」？`)) return;
    DATA.prepTasks = DATA.prepTasks.filter(x => x.id !== t.id);
    logActivity(DATA, `刪除籌備項目「${t.title}」`);
    await save(); closeModal(); renderView();
  });
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const title = document.getElementById('f_t_title').value.trim();
    if (!title) { alert('請輸入項目名稱'); return; }
    const startDate = document.getElementById('f_t_start').value, dueDate = document.getElementById('f_t_due').value;
    if (startDate && dueDate && startDate > dueDate) { alert('開始日期不能晚於到期日期'); return; }
    const deptId = document.getElementById('f_t_dept').value || null;
    if (!can('manage_tasks') && !mine.has(deptId)) { alert('只能新增自己部門的項目'); return; }
    const status = document.getElementById('f_t_status').value;
    const wasDone = t.status === 'done';
    Object.assign(t, { title, deptId, phase: document.getElementById('f_t_phase').value, startDate, dueDate,
      ownerStaffId: document.getElementById('f_t_owner').value || null, status,
      remindDays: +document.getElementById('f_t_remind').value, notes: document.getElementById('f_t_notes').value.trim() });
    if (status === 'done' && !wasDone) t.doneAt = new Date().toISOString();
    if (status !== 'done') t.doneAt = null;
    if (isNew) { t.id = uid('tk'); DATA.prepTasks.push(t); }
    logActivity(DATA, `${isNew ? '新增' : '更新'}籌備項目「${title}」（${TASK_STATUS[status]}）`);
    await save(); closeModal(); renderView();
  });
}

function openCampDateEditor() {
  const c = campInfo();
  showModal('營隊名稱與日期', `
    <div class="field"><label>營隊名稱</label><input type="text" id="f_cp_name" value="${esc(c.name || '')}"></div>
    <div class="field-row">
      <div class="field"><label>開始日期</label><input type="date" id="f_cp_start" value="${esc(c.startDate || '')}"></div>
      <div class="field"><label>結束日期</label><input type="date" id="f_cp_end" value="${esc(c.endDate || '')}"></div>
    </div>`, `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">儲存</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const start = document.getElementById('f_cp_start').value, end = document.getElementById('f_cp_end').value;
    if (start && end && start > end) { alert('結束日期不能早於開始日期'); return; }
    if (!DATA.campSessions || !DATA.campSessions.length) DATA.campSessions = [{ id: 'current' }];
    Object.assign(DATA.campSessions[0], { name: document.getElementById('f_cp_name').value.trim() || '青少年營隊', startDate: start, endDate: end });
    logActivity(DATA, `營隊日期設為 ${start || '未定'}～${end || '未定'}`);
    await save(); closeModal(); renderView();
  });
}

/* 「T-12週」這類管制點 → 以營隊開始日倒推出到期日，開始日抓到期前兩週 */
async function tasksFromMilestones() {
  const camp = campInfo();
  if (!camp.startDate) { alert('請先按「營隊日期」設定開始日期，系統才能從「T-12週」倒推出日期。'); return; }
  const existing = new Set((DATA.prepTasks || []).map(t => t.title));
  const findDept = txt => {
    const parts = String(txt || '').split(/[＋+、,，\/→]/).map(x => x.trim()).filter(x => x && !/^(總召|全|各)/.test(x)).map(x => x.replace(/(主導|部門|部)$/g, '').replace(/部$/, ''));
    /* 攻略裡的舊部門稱呼 → 系統部門名稱的關鍵字 */
    const ALIAS = { 行政: '總務', 課程: '教學', 活動: '節目', 媒體: '影音', 隊輔: '生活輔導', 辦公室: '總務', 敬拜: '敬拜', 醫護: '醫護' };
    for (const p of parts) {
      const key = ALIAS[p.slice(0, 2)] || ALIAS[p.slice(0, 3)] || p.slice(0, 2);
      const d = DATA.departments.find(dd => dd.name.includes(key)); if (d) return d.id;
    }
    return null;
  };
  const fresh = DATA.milestones.filter(m => !existing.has(m.title)).map(m => {
    const w = parseInt(String(m.phase).replace(/[^\d]/g, ''), 10);
    const due = isNaN(w) ? '' : addDays(camp.startDate, -w * 7);
    return { id: uid('tk'), title: m.title, deptId: findDept(m.dept), phase: 'prep', startDate: due ? addDays(due, -14) : '', dueDate: due,
      ownerStaffId: null, status: m.done ? 'done' : 'todo', notes: [m.dept ? '原負責：' + m.dept : '', m.criteria ? '完成判準：' + m.criteria : ''].filter(Boolean).join('\n'), remindDays: 7 };
  });
  if (!fresh.length) { alert('籌備管制點都已經產生過了。'); return; }
  if (!confirm(`會依營隊開始日 ${camp.startDate} 倒推，新增 ${fresh.length} 個籌備項目（已有同名的跳過）。部門對不上的會放在「未指定部門」。繼續？`)) return;
  DATA.prepTasks = (DATA.prepTasks || []).concat(fresh);
  logActivity(DATA, `從籌備管制點產生 ${fresh.length} 個籌備項目`);
  await save(); taskMode = 'gantt'; renderView();
}

/* 匯出 .ics：手機行事曆開啟後，每個項目到期前會跳通知（VALARM） */
function exportTasksIcs() {
  const me = myStaff(); const mine = myDeptIds();
  let list = (DATA.prepTasks || []).filter(t => t.status !== 'done' && t.dueDate);
  const scopeMine = !!(me || mine.size);
  if (scopeMine) list = list.filter(t => (me && t.ownerStaffId === me.id) || (t.deptId && mine.has(t.deptId)));
  if (!list.length) { alert(scopeMine ? '你和你的部門目前沒有排定期限的未完成項目。' : '目前沒有排定期限的未完成項目。'); return; }
  const ymd = iso => iso.replace(/-/g, '');
  const escI = t => String(t || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//camp-ops//prep-tasks//ZH', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:營隊籌備'];
  list.forEach(t => {
    const r = t.remindDays == null ? 3 : t.remindDays;
    lines.push('BEGIN:VEVENT', `UID:${t.id}@camp-ops`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(t.dueDate)}`, `DTEND;VALUE=DATE:${ymd(addDays(t.dueDate, 1))}`,
      `SUMMARY:${escI('【營隊】' + t.title + ' 到期')}`, `DESCRIPTION:${escI(taskDeptName(t) + (t.notes ? '\n' + t.notes : ''))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escI(t.title)}`, `TRIGGER:-P${r}DT-9H`, 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escI(t.title + ' 今天到期')}`, 'TRIGGER:PT9H', 'END:VALARM',
      'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = '營隊籌備提醒.ics';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ================= 討論區（籌備期腦力激盪） =================
   所有已開通的同工都看得到、都能發文與回覆。作者能改／刪自己的；
   有「管理討論區」能力的人可以置頂、標記採納、結束討論。 */
const BOARD_CATS = { idea: '點子發想', program: '節目活動', care: '學員關懷', admin: '行政總務', spiritual: '靈修信息', other: '其他' };
const BOARD_STATUS = { open: '討論中', adopted: '已採納', closed: '已結束' };
let boardCat = 'all', boardStatus = 'active', boardSort = 'recent';
const boardOpen = new Set();

function myAccountId() { return currentAccount().id; }
function relTime(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return '剛剛'; if (m < 60) return m + ' 分鐘前';
  const h = Math.round(m / 60); if (h < 24) return h + ' 小時前';
  const d = Math.round(h / 24); if (d < 30) return d + ' 天前';
  return new Date(iso).toLocaleDateString('zh-TW');
}

function renderBoard() {
  const root = document.getElementById('view-root');
  const topics = DATA.boardTopics || [], replies = DATA.boardReplies || [], votes = DATA.boardVotes || [];
  const me = myAccountId(); const mod = can('moderate_board');
  const lastAct = t => replies.filter(r => r.topicId === t.id).reduce((m, r) => r.createdAt > m ? r.createdAt : m, t.updatedAt || t.createdAt || '');
  let list = topics.slice();
  if (boardCat !== 'all') list = list.filter(t => t.category === boardCat);
  if (boardStatus === 'active') list = list.filter(t => t.status === 'open');
  else if (boardStatus !== 'all') list = list.filter(t => t.status === boardStatus);
  const voteN = t => votes.filter(v => v.topicId === t.id).length;
  list.sort((a, b) => (b.pinned - a.pinned) || (boardSort === 'votes' ? voteN(b) - voteN(a) : 0) || String(lastAct(b)).localeCompare(String(lastAct(a))));

  let html = `<div class="section-toolbar">
    <h2>討論區</h2>
    <button class="btn primary" id="newTopicBtn">＋ 發起討論</button></div>
  <p class="view-caption">籌備期的腦力激盪都可以丟在這裡：一個主題一串討論，覺得好的按 <b>+1</b>，定案的由總召標「已採納」。所有開通的同工都看得到。</p>
  <div class="section-toolbar">
    <select id="boardCat"><option value="all">全部分類</option>${Object.entries(BOARD_CATS).map(([v, l]) => `<option value="${v}" ${boardCat === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="boardStatus">${[['active', '討論中'], ['adopted', '已採納'], ['closed', '已結束'], ['all', '全部']].map(([v, l]) => `<option value="${v}" ${boardStatus === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="boardSort"><option value="recent" ${boardSort === 'recent' ? 'selected' : ''}>最新回應</option><option value="votes" ${boardSort === 'votes' ? 'selected' : ''}>最多 +1</option></select>
  </div><div class="board-list">`;
  if (!list.length) html += `<div class="empty-hint">${topics.length ? '這個篩選條件下沒有討論。' : '還沒有人發起討論，第一個點子就由你開始吧！'}</div>`;
  list.forEach(t => {
    const rs = replies.filter(r => r.topicId === t.id).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const n = voteN(t), voted = votes.some(v => v.topicId === t.id && v.accountId === me);
    const open = boardOpen.has(t.id); const isAuthor = t.authorAccountId === me;
    const dept = getDept(t.deptId);
    html += `<div class="topic ${t.pinned ? 'pinned' : ''} ts-${t.status}">
      <div class="topic-head" data-toggle-topic="${t.id}">
        <button class="vote-btn ${voted ? 'on' : ''}" data-vote="${t.id}" title="${voted ? '取消 +1' : '+1'}">▲<b>${n}</b></button>
        <div class="topic-main">
          <div class="topic-title">${t.pinned ? '<span class="pin">置頂</span>' : ''}${t.status !== 'open' ? `<span class="tstat">${BOARD_STATUS[t.status]}</span>` : ''}${esc(t.title)}</div>
          <div class="topic-meta">${BOARD_CATS[t.category] || '其他'}${dept ? '・' + esc(dept.name) : ''}・${esc(t.authorName || '')}・${relTime(t.createdAt)}・💬 ${rs.length}</div>
        </div>
      </div>`;
    if (open) {
      html += `<div class="topic-body">
        ${t.body ? `<div class="topic-text">${esc(t.body)}</div>` : ''}
        <div class="topic-actions">
          ${isAuthor || mod ? `<button class="btn small" data-edit-topic="${t.id}">編輯</button><button class="btn small danger" data-del-topic="${t.id}">刪除</button>` : ''}
          ${mod ? `<button class="btn small" data-pin="${t.id}">${t.pinned ? '取消置頂' : '置頂'}</button>
            ${t.status !== 'adopted' ? `<button class="btn small" data-tstat="${t.id}:adopted">標記已採納</button>` : ''}
            ${t.status !== 'closed' ? `<button class="btn small" data-tstat="${t.id}:closed">結束討論</button>` : ''}
            ${t.status !== 'open' ? `<button class="btn small" data-tstat="${t.id}:open">重新開啟</button>` : ''}` : ''}
        </div>
        <div class="replies">${rs.map(r => `<div class="reply"><div class="reply-meta">${esc(r.authorName || '')}・${relTime(r.createdAt)}
            ${r.authorAccountId === me || mod ? `<button class="link-btn" data-del-reply="${r.id}">刪除</button>` : ''}</div><div class="reply-text">${esc(r.body)}</div></div>`).join('')}</div>
        ${t.status === 'closed' ? '<p class="hint-text">這個討論已結束。</p>' : `<div class="reply-box"><textarea rows="2" id="rb_${t.id}" placeholder="回應或補充想法…"></textarea><button class="btn primary small" data-reply="${t.id}">送出</button></div>`}
      </div>`;
    }
    html += `</div>`;
  });
  html += `</div>`;
  root.innerHTML = html;

  document.getElementById('boardCat').addEventListener('change', e => { boardCat = e.target.value; renderBoard(); });
  document.getElementById('boardStatus').addEventListener('change', e => { boardStatus = e.target.value; renderBoard(); });
  document.getElementById('boardSort').addEventListener('change', e => { boardSort = e.target.value; renderBoard(); });
  document.getElementById('newTopicBtn').addEventListener('click', () => openTopicEditor(null));
  root.querySelectorAll('[data-toggle-topic]').forEach(el => el.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    const id = el.getAttribute('data-toggle-topic'); boardOpen.has(id) ? boardOpen.delete(id) : boardOpen.add(id); renderBoard();
  }));
  root.querySelectorAll('[data-vote]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const tid = b.getAttribute('data-vote'); const vid = 'v_' + tid + '_' + me;
    if (DATA.boardVotes.some(v => v.id === vid)) DATA.boardVotes = DATA.boardVotes.filter(v => v.id !== vid);
    else DATA.boardVotes.push({ id: vid, topicId: tid, accountId: me });
    await save(); renderBoard();
  }));
  root.querySelectorAll('[data-reply]').forEach(b => b.addEventListener('click', async () => {
    const tid = b.getAttribute('data-reply'); const box = document.getElementById('rb_' + tid);
    const body = box.value.trim(); if (!body) return;
    DATA.boardReplies.push({ id: uid('rp'), topicId: tid, body, authorAccountId: me, authorName: actorName(), createdAt: new Date().toISOString() });
    await save(); renderBoard();
  }));
  root.querySelectorAll('[data-del-reply]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('刪除這則回應？')) return;
    DATA.boardReplies = DATA.boardReplies.filter(r => r.id !== b.getAttribute('data-del-reply'));
    await save(); renderBoard();
  }));
  root.querySelectorAll('[data-edit-topic]').forEach(b => b.addEventListener('click', () => openTopicEditor(DATA.boardTopics.find(t => t.id === b.getAttribute('data-edit-topic')))));
  root.querySelectorAll('[data-del-topic]').forEach(b => b.addEventListener('click', async () => {
    const t = DATA.boardTopics.find(x => x.id === b.getAttribute('data-del-topic'));
    if (!confirm(`刪除「${t.title}」和底下所有回應？`)) return;
    DATA.boardTopics = DATA.boardTopics.filter(x => x.id !== t.id);
    DATA.boardReplies = DATA.boardReplies.filter(r => r.topicId !== t.id);
    DATA.boardVotes = DATA.boardVotes.filter(v => v.topicId !== t.id);
    logActivity(DATA, `刪除討論「${t.title}」`);
    await save(); renderBoard();
  }));
  root.querySelectorAll('[data-pin]').forEach(b => b.addEventListener('click', async () => {
    const t = DATA.boardTopics.find(x => x.id === b.getAttribute('data-pin')); t.pinned = !t.pinned; t.updatedAt = new Date().toISOString();
    await save(); renderBoard();
  }));
  root.querySelectorAll('[data-tstat]').forEach(b => b.addEventListener('click', async () => {
    const [id, st] = b.getAttribute('data-tstat').split(':'); const t = DATA.boardTopics.find(x => x.id === id);
    t.status = st; t.updatedAt = new Date().toISOString();
    logActivity(DATA, `討論「${t.title}」標記為「${BOARD_STATUS[st]}」`);
    await save(); renderBoard();
  }));
}

function openTopicEditor(t) {
  const isNew = !t; t = t || { title: '', body: '', category: 'idea', deptId: null };
  showModal(isNew ? '發起討論' : '編輯討論', `
    <div class="field"><label>標題 *</label><input type="text" id="f_tp_title" value="${esc(t.title)}" placeholder="一句話說出你的點子或問題"></div>
    <div class="field-row">
      <div class="field"><label>分類</label><select id="f_tp_cat">${Object.entries(BOARD_CATS).map(([v, l]) => `<option value="${v}" ${t.category === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>相關部門</label><select id="f_tp_dept"><option value="">（不限）</option>${DATA.departments.map(d => `<option value="${d.id}" ${t.deptId === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>內容</label><textarea id="f_tp_body" rows="6" placeholder="想法、理由、需要誰幫忙…">${esc(t.body || '')}</textarea></div>`,
    `<button class="btn" id="cancelBtn">取消</button><button class="btn primary" id="submitBtn">${isNew ? '發布' : '儲存'}</button>`);
  document.getElementById('cancelBtn').addEventListener('click', closeModal);
  document.getElementById('submitBtn').addEventListener('click', async () => {
    const title = document.getElementById('f_tp_title').value.trim();
    if (!title) { alert('請輸入標題'); return; }
    const now = new Date().toISOString();
    Object.assign(t, { title, category: document.getElementById('f_tp_cat').value, deptId: document.getElementById('f_tp_dept').value || null,
      body: document.getElementById('f_tp_body').value.trim(), updatedAt: now });
    if (isNew) {
      Object.assign(t, { id: uid('tp'), authorAccountId: myAccountId(), authorName: actorName(), status: 'open', pinned: false, createdAt: now });
      DATA.boardTopics.push(t); boardOpen.add(t.id);
      logActivity(DATA, `發起討論「${title}」`);
    }
    await save(); closeModal(); renderBoard();
  });
}

/* ---------- 重新載入雲端資料：看到別人剛才的修改（尚未做即時同步前的替代） ---------- */
let lastCloudLoad = Date.now();
async function reloadCloud(silent) {
  if (!Cloud.isEnabled() || !CLOUD_ACCOUNT) return;
  const btn = document.getElementById('refreshBtn');
  try {
    if (btn) { btn.disabled = true; btn.textContent = '更新中…'; }
    setSyncState('saving');
    DATA = await loadDataAsync();
    migrateRoleCaps();
    applyCloudIdentity(CLOUD_ACCOUNT);
    lastCloudLoad = Date.now();
    renderBell(); renderView();
    setSyncState('ok');
  } catch (e) {
    setSyncState('error', e.message || String(e));
    if (!silent) alert(friendlyError('更新失敗', e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '↻ 更新'; }
  }
}
document.getElementById('refreshBtn').addEventListener('click', () => reloadCloud(false));
/* 切到討論區或籌備進度時，資料超過一分鐘沒更新就自動抓最新的 */
document.getElementById('tabbar').addEventListener('click', e => {
  const b = e.target.closest('.tab-btn'); if (!b) return;
  const v = b.getAttribute('data-view');
  if ((v === 'board' || v === 'tasks') && Date.now() - lastCloudLoad > 60000) reloadCloud(true);
});

/* ---------- 深淺色：預設跟系統，按鈕可切換並記住 ---------- */
(function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('camp-theme'); } catch (e) {}
  if (saved) document.documentElement.dataset.theme = saved;
  const btn = document.getElementById('themeBtn');
  if (btn) btn.addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const next = cur === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('camp-theme', next); } catch (e) {}
  });
})();

const VIEWS = { tasks: renderTasks, board: renderBoard, departments: renderDepartments, staff: renderStaff, campers: renderCampers, rooms: renderRooms, rollcall: renderRollCall, squadmgmt: renderSquads, timetable: renderTimetable, rundown: renderRundown, live: renderLive, incidents: renderIncidents, scores: renderScores, notices: renderNotices, playbook: renderPlaybook, roles: renderRoles, log: renderLog };

function renderView() { (VIEWS[currentView] || renderTasks)(); renderReminders(); }

function renderRoleSelect() {
  /* 雲端模式下身份由登入決定，沒有切換選單 */
  if (Cloud.isEnabled()) return;
  const sel = document.getElementById('roleSelect');
  if (!sel) return;
  if (!DATA.accounts.some(a => a.id === currentAccountId)) currentAccountId = DATA.accounts[0].id;
  sel.innerHTML = DATA.accounts.map(a => `<option value="${a.id}" ${a.id === currentAccountId ? 'selected' : ''}>${esc(accountDisplayName(a))}</option>`).join('');
}

document.getElementById('tabbar').addEventListener('click', e => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  currentView = btn.getAttribute('data-view');
  renderView();
});

document.getElementById('roleSelect').addEventListener('change', e => {
  currentAccountId = e.target.value;
  toggleNoticePanel(true);
  renderBell();
  renderView();
});

/* 通知鈴鐺 */
document.getElementById('bellBtn').addEventListener('click', e => { e.stopPropagation(); toggleNoticePanel(); });
document.addEventListener('click', e => {
  const panel = document.getElementById('noticePanel');
  const btn = document.getElementById('bellBtn');
  if (panel && panel.classList.contains('open') && !panel.contains(e.target) && !btn.contains(e.target)) toggleNoticePanel(true);
});

/* ================= 同步狀態指示 ================= */
function setSyncState(state, msg) {
  const el = document.getElementById('syncState');
  if (!el) return;
  if (!Cloud.isEnabled()) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'sync-state ' + state;
  el.textContent = state === 'ok' ? '已同步' : (state === 'saving' ? '儲存中…' : '儲存失敗');
  el.title = msg || '';
}

/* ================= 啟動流程 ================= */

/* 申請者自填的身分。⚠ 這只是給審核者看的參考，不帶任何權限——
   真正的權限來自總召指派的角色，而把關在 RLS。見 CLAUDE.md 約束 6。 */
const IDENTITY_LABELS = { camper: '參與學員', server: '服事者', dept_head: '部門主管' };

const AUTH_CARDS = ['loginCard', 'signupCard', 'applyCard', 'waitCard'];

function showAuthCard(id) {
  document.getElementById('app').hidden = true;
  document.getElementById('authGate').hidden = false;
  AUTH_CARDS.forEach(c => {
    const el = document.getElementById(c);
    if (el) el.hidden = (c !== id);
  });
}

function setAuthError(elId, message) {
  const err = document.getElementById(elId);
  if (!err) return;
  if (message) { err.textContent = message; err.hidden = false; } else { err.hidden = true; }
}

function showLogin(message) {
  showAuthCard('loginCard');
  setAuthError('loginError', message);
}

/* 已有登入身分，但還沒在營隊名冊上 */
async function showApply(email) {
  showAuthCard('applyCard');
  setAuthError('applyError', null);
  document.getElementById('applyWho').textContent =
    `已登入為 ${email}。這組帳號還沒有營隊權限，請填寫部門與身分送審。`;

  /* 申請者還通不過 is_signed_in()，讀不到 departments 表，
     改用只回傳 id+name 的 RPC（見 cloud.js 的 departmentList）。 */
  const box = document.getElementById('applyDepts');
  box.innerHTML = '<span class="empty-hint" style="padding:0;">載入部門中…</span>';
  try {
    const depts = await Cloud.departmentList();
    box.innerHTML = depts.length
      ? depts.map(d => `<label class="checkbox-chip">
          <input type="checkbox" name="applyDept" value="${esc(d.id)}">${esc(d.name)}</label>`).join('')
      : '<span class="empty-hint" style="padding:0;">目前沒有部門可選，送出後由總召指派。</span>';
  } catch (e) {
    box.innerHTML = '<span class="empty-hint" style="padding:0;">部門清單載入失敗，可先送出，由總召指派。</span>';
  }
}

/* 已送審或被停用 */
function showWait(acct) {
  showAuthCard('waitCard');
  const pending = acct.status === 'pending';
  document.getElementById('waitTitle').textContent = pending ? '等待開通' : '帳號已停用';
  document.getElementById('waitBody').textContent = pending
    ? `申請已送出（${IDENTITY_LABELS[acct.requestedIdentity] || '未填身分'}），總召確認身分後就會開通。開通後按「重新檢查」即可進入。`
    : '這組帳號已被停用。如需恢復請聯絡總召。';
}

function showApp() {
  document.getElementById('authGate').hidden = true;
  document.getElementById('app').hidden = false;
}

/* 雲端模式下，目前身份來自登入帳號，不再由下拉選單切換 */
let CLOUD_ACCOUNT = null;

function applyCloudIdentity(acct) {
  CLOUD_ACCOUNT = acct;
  /* 把雲端帳號併入 DATA，讓既有的 currentAccount()/currentRoleObj() 照常運作 */
  if (!DATA.accounts.some(a => a.id === acct.id)) DATA.accounts.push({
    id: acct.id, staffId: acct.staffId, label: acct.label, roleId: acct.roleId
  });
  if (acct.role && !DATA.roles.some(r => r.id === acct.role.id)) DATA.roles.push(acct.role);
  currentAccountId = acct.id;

  const box = document.getElementById('whoami');
  if (box) {
    const s = getStaff(acct.staffId);
    const roleName = acct.role ? acct.role.name : '未指派角色';
    box.textContent = `${roleName}｜${s ? s.name : (acct.label || acct.email)}`;
    box.hidden = false;
  }
  document.getElementById('roleBlockLocal').hidden = true;
  document.getElementById('logoutBtn').hidden = false;
}

/* 連不上 Supabase（專案暫停、斷網）時，瀏覽器只會丟出 Failed to fetch，使用者看不懂 */
function friendlyError(prefix, e) {
  const m = (e && e.message) || String(e);
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return prefix + '：目前連不上資料庫。請確認網路，或通知總召檢查 Supabase 專案是否暫停。';
  return prefix + '：' + m;
}

async function boot() {
  const cloud = Cloud.init();

  if (!cloud) {
    /* ---- 單機模式：維持原本的身份切換選單 ---- */
    DATA = loadData();
    migrateRoleCaps();
    document.getElementById('roleBlockLocal').hidden = false;
    document.getElementById('logoutBtn').hidden = true;
    showApp();
    renderRoleSelect();
    renderBell();
    renderView();
    return;
  }

  /* ---- 雲端模式 ---- */
  const session = await Cloud.getSession();
  if (!session) { showLogin(); return; }

  try {
    setSyncState('saving');
    const acct = await Cloud.loadMyAccount();
    if (!acct) { await Cloud.signOut(); showLogin('登入狀態失效，請重新登入。'); return; }
    /* 三種「進不去」的狀態要分開處理，否則使用者不知道下一步該做什麼：
       沒有列＝還沒申請；pending＝等審核；disabled＝已停用。 */
    if (acct.missing) { await showApply(acct.email); return; }
    if (acct.pending) { showWait(acct); return; }

    DATA = await loadDataAsync();
    migrateRoleCaps();
    applyCloudIdentity(acct);
    lastCloudLoad = Date.now();
    document.getElementById('refreshBtn').hidden = false;
    showApp();
    renderBell();
    renderView();
    setSyncState('ok');
  } catch (e) {
    console.error(e);
    showLogin(friendlyError('載入資料失敗', e));
  }
}

/* 登入表單 */
document.getElementById('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = document.getElementById('loginBtn');
  const email = document.getElementById('loginEmail').value.trim();
  const pw = document.getElementById('loginPassword').value;
  if (!email || !pw) { showLogin('請輸入電子郵件與密碼。'); return; }
  btn.disabled = true; btn.textContent = '登入中…';
  try {
    await Cloud.signIn(email, pw);
    await boot();
  } catch (err) {
    showLogin(err.message === 'Invalid login credentials' ? '電子郵件或密碼不正確。' : friendlyError('登入失敗', err));
  } finally {
    btn.disabled = false; btn.textContent = '登入';
  }
});

/* 註冊：只建立登入身分，之後還要送審 */
document.getElementById('toSignupBtn').addEventListener('click', () => {
  setAuthError('signupError', null);
  showAuthCard('signupCard');
});
document.getElementById('backToLoginBtn').addEventListener('click', () => showLogin());

document.getElementById('signupForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = document.getElementById('signupBtn');
  const email = document.getElementById('signupEmail').value.trim();
  const pw = document.getElementById('signupPassword').value;
  if (!email || pw.length < 6) { setAuthError('signupError', '請填電子郵件，密碼至少 6 碼。'); return; }
  btn.disabled = true; btn.textContent = '註冊中…';
  try {
    const { needsConfirm } = await Cloud.signUp(email, pw);
    if (needsConfirm) {
      /* 專案開了信箱確認：此時還沒有 session，無法送審 */
      showLogin(`註冊成功。請先到 ${email} 收確認信完成驗證，再回來登入並填寫身分。`);
    } else {
      await boot();   // 直接拿到 session，會落到申請表
    }
  } catch (err) {
    setAuthError('signupError', '註冊失敗：' + (err.message || err));
  } finally {
    btn.disabled = false; btn.textContent = '註冊';
  }
});

/* 送出身分申請 */
document.getElementById('applyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = document.getElementById('applyBtn');
  const name = document.getElementById('applyName').value.trim();
  const identity = document.getElementById('applyIdentity').value;
  const note = document.getElementById('applyNote').value.trim();
  const deptIds = Array.from(document.querySelectorAll('input[name=applyDept]:checked')).map(cb => cb.value);
  if (!name) { setAuthError('applyError', '請填寫姓名。'); return; }
  /* 學員不屬於任何服事部門，其餘身分至少要選一個，否則總召無從判斷 */
  /* 新資料庫還沒有任何部門時（第一位總召註冊），不能要求勾選 */
  const hasDeptOptions = document.querySelectorAll('input[name=applyDept]').length > 0;
  if (identity !== 'camper' && hasDeptOptions && !deptIds.length) {
    setAuthError('applyError', '請至少勾選一個服事部門。'); return;
  }
  btn.disabled = true; btn.textContent = '送出中…';
  try {
    const status = await Cloud.requestAccess(identity, name, note, deptIds);
    /* 名單內的總召信箱（bootstrap_admins）會直接開通，不必等審核 */
    if (status === 'active') { await boot(); return; }
    showWait({ status, requestedIdentity: identity });
  } catch (err) {
    setAuthError('applyError', '送出失敗：' + (err.message || err));
  } finally {
    btn.disabled = false; btn.textContent = '送出申請';
  }
});

/* 學員沒有服事部門，不要逼他勾 */
document.getElementById('applyIdentity').addEventListener('change', e => {
  document.getElementById('applyDeptField').hidden = (e.target.value === 'camper');
});

document.getElementById('waitRefreshBtn').addEventListener('click', () => boot());

[['applyLogoutBtn'], ['waitLogoutBtn']].forEach(([id]) => {
  document.getElementById(id).addEventListener('click', async () => {
    await Cloud.signOut();
    location.reload();
  });
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  if (!confirm('確定要登出嗎？')) return;
  await Cloud.signOut();
  location.reload();
});

boot();
