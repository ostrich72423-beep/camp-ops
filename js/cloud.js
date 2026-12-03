/* =====================================================================
   雲端資料層（Supabase）
   =====================================================================
   設計重點：
   1. 前端仍然操作同一個記憶體中的 DATA 物件，形狀與單機版完全一致，
      所以 app.js 的 14 個繪製函式不需要改寫。
   2. 儲存時會比對前後差異，只把「有變動的集合」寫回資料庫，
      兩個人同時改不同東西不會互相覆蓋。
   3. 巢狀結構（部門的小部門、同工的部門指派與到隊日、角色的能力、
      節目場次的流程項目、通知的已讀）在寫入時拆成關聯表，
      讀取時再組裝回巢狀形狀。
   ===================================================================== */

const Cloud = (function () {
  let sb = null;            // Supabase client
  let enabled = false;      // 是否為雲端模式
  let snapshot = {};        // 上次同步後的各集合快照（用於差異比對）

  /* ---------- 集合 ⇄ 資料表 對應 ----------
     key      前端 DATA 的欄位名
     table    主表名稱
     toRow    單筆 JS 物件 → 資料表 row
     fromRow  資料表 row → 單筆 JS 物件
     children 巢狀子表（寫入時展開、讀取時組裝）

     ⚠️ 順序即寫入順序，必須符合外鍵相依性：
        被參照的表要排在參照它的表前面。
        例如 campers 參照 squads 與 rooms，所以必須排在兩者之後；
        floors 參照 buildings、rooms 參照 floors，依此類推。
  */
  const COLLECTIONS = [
    {
      /* 營隊本身（名稱、日期）。其他表的 session_id 都參照它，所以排第一；只有一列，不刪除 */
      key: 'campSessions', table: 'camp_sessions', order: 'id', noDelete: true,
      toRow: c => ({ id: c.id, name: c.name || '青少年營隊', start_date: c.startDate || null, end_date: c.endDate || null }),
      fromRow: r => ({ id: r.id, name: r.name, startDate: r.start_date || '', endDate: r.end_date || '' })
    },
    {
      key: 'campDays', table: 'camp_days', order: 'day_index',
      toRow: d => ({ id: d.id, session_id: 'current', day_index: d.index, label: d.label }),
      fromRow: r => ({ id: r.id, index: r.day_index, label: r.label })
    },
    {
      key: 'departments', table: 'departments', order: 'sort_order',
      toRow: (d, i) => ({ id: d.id, session_id: 'current', name: d.name, sort_order: i }),
      fromRow: r => ({ id: r.id, name: r.name, subDepts: [] }),
      children: [{
        table: 'sub_departments', parentField: 'department_id', listField: 'subDepts',
        toRow: (sd, i, parent) => ({ id: sd.id, department_id: parent.id, name: sd.name, sort_order: i }),
        fromRow: r => ({ id: r.id, name: r.name })
      }]
    },
    {
      key: 'staff', table: 'staff', order: 'id',
      toRow: s => ({
        id: s.id, name: s.name, phone: s.phone || null,
        emergency_contact: s.emergency || null, skills: s.skills || [],
        room_id: s.roomId || null,
        status_value: (s.status && s.status.value) || 'idle',
        status_task: (s.status && s.status.taskText) || null,
        status_updated_at: (s.status && s.status.updatedAt) || null
      }),
      fromRow: r => ({
        id: r.id, name: r.name, phone: r.phone || '', emergency: r.emergency_contact || '',
        skills: r.skills || [], roomId: r.room_id || null,
        assignments: [], attendance: {},
        status: { value: r.status_value, taskText: r.status_task || '', updatedAt: r.status_updated_at || '' }
      }),
      children: [
        {
          table: 'staff_departments', parentField: 'staff_id', listField: 'assignments',
          toRow: (a, i, parent) => ({
            staff_id: parent.id, department_id: a.deptId,
            sub_department_id: a.subDeptId || null, is_lead: !!a.isLead
          }),
          fromRow: r => ({ deptId: r.department_id, subDeptId: r.sub_department_id, isLead: r.is_lead }),
          noId: true
        },
        {
          /* 到隊日在 JS 是 { day1:true, day2:true }，在資料庫是每天一列 */
          table: 'staff_camp_days', parentField: 'staff_id', listField: 'attendance',
          isMap: true, valueField: 'camp_day_id',
          toRows: (attendance, parent) => Object.keys(attendance || {})
            .filter(k => attendance[k])
            .map(k => ({ staff_id: parent.id, camp_day_id: k })),
          intoMap: (rows) => { const m = {}; rows.forEach(r => { m[r.camp_day_id] = true; }); return m; },
          noId: true
        }
      ]
    },
    {
      /* 由部門賦予的能力。參照 departments，故必須排在它之後。
         複合主鍵、沒有 id 欄位，所以用 valueField 走精準差異比對的路徑。 */
      key: 'deptCaps', table: 'dept_caps',
      toRow: dc => ({ id: dc.id, department_id: dc.deptId, cap: dc.cap }),
      fromRow: r => ({ id: r.id, deptId: r.department_id, cap: r.cap })
    },
    {
      key: 'roles', table: 'roles', order: 'sort_order',
      toRow: (r, i) => ({
        id: r.id, session_id: 'current', name: r.name,
        scope_type: r.scopeType, builtin: !!r.builtin, sort_order: i
      }),
      fromRow: r => ({ id: r.id, name: r.name, scopeType: r.scope_type, builtin: r.builtin, caps: [] }),
      children: [{
        /* 能力在 JS 是字串陣列，在資料庫是每項一列 */
        table: 'role_caps', parentField: 'role_id', listField: 'caps',
        isStringList: true, valueField: 'cap',
        toRows: (caps, parent) => (caps || []).map(c => ({ role_id: parent.id, cap: c })),
        intoList: rows => rows.map(r => r.cap),
        noId: true
      }]
    },
    {
      key: 'accounts', table: 'accounts', order: 'created_at',
      toRow: a => ({
        id: a.id, auth_user_id: a.authUserId || null, staff_id: a.staffId || null,
        label: a.label || null, role_id: a.roleId || null, status: a.status || 'active',
        email: a.email || null, requested_identity: a.requestedIdentity || null,
        requested_note: a.requestedNote || null, requested_at: a.requestedAt || null,
        requested_departments: a.requestedDepartments || null
      }),
      fromRow: r => ({
        id: r.id, authUserId: r.auth_user_id, staffId: r.staff_id,
        label: r.label || '', roleId: r.role_id, status: r.status,
        email: r.email || '', requestedIdentity: r.requested_identity || null,
        requestedNote: r.requested_note || '', requestedAt: r.requested_at || null,
        requestedDepartments: r.requested_departments || []
      }),
      uuidId: true,
      /* ⚠ noDelete 是必要的，不是效能考量。
         syncCollection 的刪除判斷是「資料庫現有 id」對「記憶體現有 id」，
         不是對快照。待審帳號由資料庫端的 RPC 建立，總召頁面上的 DATA 不會有它；
         若允許刪除，總召一存檔就會把剛進來的申請當成已刪除清掉。
         帳號的「刪除」一律改走 status='disabled'——硬刪也會破壞 activity_log 的歸屬。 */
      noDelete: true
    },
    {
      key: 'divisions', table: 'divisions', order: 'sort_order',
      toRow: (d, i) => ({ id: d.id, session_id: 'current', name: d.name, leader_staff_id: d.leaderStaffId || null, sort_order: i }),
      fromRow: r => ({ id: r.id, name: r.name, leaderStaffId: r.leader_staff_id })
    },
    {
      key: 'squads', table: 'squads', order: 'sort_order',
      toRow: (q, i) => ({
        id: q.id, division_id: q.divisionId || null, name: q.name,
        leader_staff_id: q.leaderStaffId || null, co_leader_staff_id: q.coLeaderStaffId || null,
        sort_order: i
      }),
      fromRow: r => ({
        id: r.id, divisionId: r.division_id, name: r.name, score: r.score_cache || 0,
        leaderStaffId: r.leader_staff_id, coLeaderStaffId: r.co_leader_staff_id
      })
    },
    {
      key: 'buildings', table: 'buildings', order: 'sort_order',
      toRow: (b, i) => ({ id: b.id, session_id: 'current', name: b.name, sort_order: i }),
      fromRow: r => ({ id: r.id, name: r.name })
    },
    {
      key: 'floors', table: 'floors', order: 'sort_order',
      toRow: (f, i) => ({
        id: f.id, building_id: f.buildingId, name: f.name, gender: f.gender,
        captain_staff_id: f.captainStaffId || null, sort_order: i
      }),
      fromRow: r => ({
        id: r.id, buildingId: r.building_id, name: r.name, gender: r.gender,
        captainStaffId: r.captain_staff_id
      })
    },
    {
      key: 'rooms', table: 'rooms', order: 'sort_order',
      toRow: (rm, i) => ({
        id: rm.id, floor_id: rm.floorId, name: rm.name, capacity: rm.capacity,
        gender: rm.gender, captain_staff_id: rm.captainStaffId || null, sort_order: i
      }),
      fromRow: r => ({
        id: r.id, floorId: r.floor_id, name: r.name, capacity: r.capacity,
        gender: r.gender, captainStaffId: r.captain_staff_id
      })
    },
    {
      key: 'campers', table: 'campers', order: 'id',
      toRow: c => ({
        id: c.id, name: c.name, gender: c.gender,
        grade: c.grade || null, phone: c.phone || null,
        emergency_contact: c.emergencyContact || null, medical_notes: c.medicalNotes || null,
        check_in_status: c.checkIn || 'pending',
        squad_id: c.squadId || null, room_id: c.roomId || null
      }),
      fromRow: r => ({
        id: r.id, name: r.name, gender: r.gender, squadId: r.squad_id, roomId: r.room_id,
        grade: r.grade || '', phone: r.phone || '', emergencyContact: r.emergency_contact || '',
        medicalNotes: r.medical_notes || '', checkIn: r.check_in_status || 'pending'
      })
    },
    {
      key: 'rollCall', table: 'roll_call', order: 'recorded_at', noDelete: true,
      toRow: rc => ({
        id: rc.id, camp_day_id: rc.dayId, session: rc.session, camper_id: rc.camperId,
        room_id: rc.roomId || null, status: rc.status, recorded_by: rc.by || null
      }),
      fromRow: r => ({
        id: r.id, dayId: r.camp_day_id, session: r.session, camperId: r.camper_id,
        roomId: r.room_id, status: r.status, by: r.recorded_by || '',
        at: r.recorded_at ? String(r.recorded_at).slice(11, 19) : ''
      }),
      uuidId: true
    },
    {
      key: 'agendaItems', table: 'agenda_items', order: 'time',
      toRow: (a, i) => ({
        id: a.id, camp_day_id: a.dayId || 'day1', time: a.time,
        title: a.title, location: a.location || null, sort_order: i
      }),
      fromRow: r => ({ id: r.id, dayId: r.camp_day_id, time: r.time, title: r.title, location: r.location || '' })
    },
    {
      key: 'duties', table: 'duties', order: 'id',
      toRow: d => ({
        id: d.id, agenda_item_id: d.agendaItemId, staff_id: d.staffId,
        task_name: d.taskName, location: d.location || null
      }),
      fromRow: r => ({
        id: r.id, agendaItemId: r.agenda_item_id, staffId: r.staff_id,
        taskName: r.task_name, location: r.location || ''
      }),
      uuidId: true
    },
    {
      key: 'rundownSessions', table: 'rundown_sessions', order: 'sort_order',
      toRow: (s, i) => ({ id: s.id, camp_day_id: s.dayId, title: s.title, sort_order: i }),
      fromRow: r => ({ id: r.id, dayId: r.camp_day_id, title: r.title, items: [] }),
      children: [{
        table: 'rundown_items', parentField: 'session_id', listField: 'items',
        toRow: (it, i, parent) => ({
          id: it.id, session_id: parent.id, time_start: it.timeStart, time_end: it.timeEnd,
          content: it.content, people: it.people || null, screen: it.screen || null,
          lights: it.lights || null, audio: it.audio || null, notes: it.notes || null, sort_order: i
        }),
        fromRow: r => ({
          id: r.id, timeStart: r.time_start || '', timeEnd: r.time_end || '', content: r.content,
          people: r.people || '', screen: r.screen || '', lights: r.lights || '',
          audio: r.audio || '', notes: r.notes || ''
        }),
        uuidId: true, order: 'sort_order'
      }]
    },
    {
      key: 'deptSchedule', table: 'dept_schedule', order: 'time_start',
      toRow: e => ({
        id: e.id, camp_day_id: e.dayId, dept_id: e.deptId,
        time_start: e.timeStart, time_end: e.timeEnd, content: e.text
      }),
      fromRow: r => ({
        id: r.id, dayId: r.camp_day_id, deptId: r.dept_id,
        timeStart: r.time_start, timeEnd: r.time_end, text: r.content
      }),
      uuidId: true
    },
    {
      key: 'incidents', table: 'incidents', order: 'reported_at', noDelete: true,
      toRow: i => ({
        id: i.id, type: i.type, severity: i.severity, location: i.location,
        description: i.desc, status: i.status, reporter_name: i.reporterName,
        responder_name: i.responderName || null, note: i.note || null
      }),
      fromRow: r => ({
        id: r.id, type: r.type, severity: r.severity, location: r.location || '',
        desc: r.description, status: r.status, reporterName: r.reporter_name || '',
        reportedAt: r.reported_at ? String(r.reported_at).slice(11, 19) : '',
        responderName: r.responder_name || '',
        claimedAt: r.claimed_at ? String(r.claimed_at).slice(11, 19) : '',
        resolvedAt: r.resolved_at ? String(r.resolved_at).slice(11, 19) : '',
        note: r.note || ''
      }),
      uuidId: true, desc: true
    },
    {
      key: 'scoreEntries', table: 'score_entries', order: 'created_at', appendOnly: true,
      toRow: e => ({
        id: e.id, squad_id: e.squadId, points: e.points, category: e.category,
        note: e.note || null, submitted_by_name: e.by || null
      }),
      fromRow: r => ({
        id: r.id, squadId: r.squad_id, points: r.points, category: r.category,
        note: r.note || '', by: r.submitted_by_name || '',
        ts: r.created_at ? String(r.created_at).slice(11, 19) : ''
      }),
      uuidId: true, desc: true
    },
    {
      key: 'notifications', table: 'notifications', order: 'created_at', appendOnly: true,
      toRow: n => ({
        id: n.id, type: n.type, title: n.title, body: n.body || null,
        priority: n.priority, scope: n.scope, scope_id: n.scopeId || null,
        required_cap: n.requiredCap || null, created_by: n.createdBy || null
      }),
      fromRow: r => ({
        id: r.id, type: r.type, title: r.title, body: r.body || '',
        priority: r.priority, scope: r.scope, scopeId: r.scope_id,
        requiredCap: r.required_cap, createdBy: r.created_by || '',
        createdAt: r.created_at ? String(r.created_at).slice(11, 19) : '',
        readBy: []
      }),
      uuidId: true, desc: true,
      children: [{
        table: 'notification_reads', parentField: 'notification_id', listField: 'readBy',
        isStringList: true, valueField: 'account_id',
        toRows: (readBy, parent) => (readBy || []).map(a => ({ notification_id: parent.id, account_id: a })),
        intoList: rows => rows.map(r => r.account_id),
        noId: true
      }]
    },
    {
      key: 'activityLog', table: 'activity_log', order: 'created_at', appendOnly: true,
      toRow: l => ({ id: l.id, content: l.text, actor_name: l.actor || null, account_id: l.accountId || null }),
      fromRow: r => ({
        id: r.id, text: r.content, actor: r.actor_name || null, accountId: r.account_id || null,
        ts: r.created_at ? String(r.created_at).slice(11, 19) : ''
      }),
      uuidId: true, desc: true
    },
    {
      key: 'milestones', table: 'milestones', order: 'sort_order',
      toRow: (m, i) => ({
        id: m.id, session_id: 'current', phase: m.phase, title: m.title,
        dept: m.dept || null, criteria: m.criteria || null, done: !!m.done, sort_order: i
      }),
      fromRow: r => ({
        id: r.id, phase: r.phase, title: r.title, dept: r.dept || '',
        criteria: r.criteria || '', done: r.done
      }),
      uuidId: true
    },
    {
      key: 'planbook', table: 'planbook', order: 'sort_order',
      toRow: (p, i) => ({ id: p.id, session_id: 'current', title: p.title, content: p.content || null, sort_order: i }),
      fromRow: r => ({ id: r.id, title: r.title, content: r.content || '' }),
      uuidId: true
    },
    {
      /* 各部門籌備／執行項目（甘特圖）。參照 departments 與 staff */
      key: 'prepTasks', table: 'prep_tasks', order: 'sort_order',
      toRow: (t, i) => ({
        id: t.id, session_id: 'current', dept_id: t.deptId || null, title: t.title, phase: t.phase || 'prep',
        start_date: t.startDate || null, due_date: t.dueDate || null, owner_staff_id: t.ownerStaffId || null,
        status: t.status || 'todo', notes: t.notes || null, remind_days: t.remindDays == null ? 3 : t.remindDays,
        sort_order: i, done_at: t.doneAt || null
      }),
      fromRow: r => ({
        id: r.id, deptId: r.dept_id, title: r.title, phase: r.phase, startDate: r.start_date || '', dueDate: r.due_date || '',
        ownerStaffId: r.owner_staff_id, status: r.status, notes: r.notes || '', remindDays: r.remind_days, doneAt: r.done_at || null
      })
    },
    {
      /* 討論區：主題 → 回覆 → +1。三張表各自一個集合，
         這樣別人按 +1 或回覆時，不會去改到作者的主題列（RLS 只讓作者與管理者改主題） */
      key: 'boardTopics', table: 'board_topics', order: 'created_at',
      toRow: t => ({
        id: t.id, session_id: 'current', title: t.title, body: t.body || null, category: t.category || 'idea',
        dept_id: t.deptId || null, author_account_id: t.authorAccountId || null, author_name: t.authorName || null,
        status: t.status || 'open', pinned: !!t.pinned, created_at: t.createdAt || new Date().toISOString(), updated_at: t.updatedAt || t.createdAt || new Date().toISOString()
      }),
      fromRow: r => ({
        id: r.id, title: r.title, body: r.body || '', category: r.category, deptId: r.dept_id,
        authorAccountId: r.author_account_id, authorName: r.author_name || '', status: r.status, pinned: r.pinned,
        createdAt: r.created_at, updatedAt: r.updated_at
      })
    },
    {
      key: 'boardReplies', table: 'board_replies', order: 'created_at',
      toRow: r => ({ id: r.id, topic_id: r.topicId, body: r.body, author_account_id: r.authorAccountId || null,
        author_name: r.authorName || null, created_at: r.createdAt || new Date().toISOString() }),
      fromRow: r => ({ id: r.id, topicId: r.topic_id, body: r.body, authorAccountId: r.author_account_id,
        authorName: r.author_name || '', createdAt: r.created_at })
    },
    {
      key: 'boardVotes', table: 'board_votes', order: 'created_at',
      toRow: v => ({ id: v.id, topic_id: v.topicId, account_id: v.accountId }),
      fromRow: r => ({ id: r.id, topicId: r.topic_id, accountId: r.account_id })
    }
  ];

  /* ---------- 初始化 ---------- */
  function init() {
    const cfg = window.CAMP_CONFIG || {};
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { enabled = false; return false; }
    if (!window.supabase || !window.supabase.createClient) {
      console.warn('Supabase 函式庫未載入，退回單機模式');
      enabled = false; return false;
    }
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    enabled = true;
    return true;
  }

  function isEnabled() { return enabled; }
  function client() { return sb; }

  /* ---------- 驗證 ---------- */
  async function getSession() {
    if (!enabled) return null;
    const { data } = await sb.auth.getSession();
    return data.session || null;
  }
  async function signIn(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }
  async function signOut() { if (sb) await sb.auth.signOut(); }

  /* 註冊只建立登入身分，不會給任何資料權限——要等 requestAccess() 送審、
     總召開通後才通得過 is_signed_in()。 */
  async function signUp(email, password) {
    const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
    /* 專案若開啟信箱確認，這裡不會有 session，要先收信 */
    return { needsConfirm: !data.session, data };
  }

  /* 依登入者的 auth uid 找出對應帳號（含角色與能力） */
  async function loadMyAccount() {
    const session = await getSession();
    if (!session) return null;
    const { data, error } = await sb
      .from('accounts')
      .select('id, staff_id, label, role_id, status, requested_identity, roles(id, name, scope_type, builtin), role:roles(id)')
      .eq('auth_user_id', session.user.id)
      .maybeSingle();
    if (error) throw error;
    /* 沒有列＝還沒申請；有列但非 active＝待審或已停用。兩者都不能進系統，
       但要分開處理：前者顯示申請表，後者顯示等待或停用說明。 */
    if (!data) return { missing: true, email: session.user.email };
    if (data.status !== 'active') {
      return { pending: true, status: data.status, email: session.user.email,
               requestedIdentity: data.requested_identity };
    }
    const caps = await sb.from('role_caps').select('cap').eq('role_id', data.role_id);
    return {
      id: data.id, staffId: data.staff_id, label: data.label,
      roleId: data.role_id,
      role: data.roles ? {
        id: data.roles.id, name: data.roles.name,
        scopeType: data.roles.scope_type, builtin: data.roles.builtin,
        caps: (caps.data || []).map(c => c.cap)
      } : null,
      email: session.user.email
    };
  }

  /* 送出帳號申請。身份別只是給審核者看的參考，實際角色由總召指派——
     status 與 role_id 都由資料庫端的 security definer 函式寫入，呼叫端無法指定。 */
  async function requestAccess(identity, displayName, note, deptIds) {
    const { data, error } = await sb.rpc('request_account_access', {
      p_identity: identity, p_display_name: displayName || '', p_note: note || '',
      p_departments: deptIds || []
    });
    if (error) throw error;
    return data;   // 'pending'／'active'／'disabled'
  }

  /* 申請者還通不過 is_signed_in()，讀不到 departments 表。
     用一支只回傳 id+name 的函式讓他挑部門，不必為此放寬整張表的讀取權限。 */
  async function departmentList() {
    const { data, error } = await sb.rpc('public_department_list');
    if (error) throw error;
    return (data || []).map(d => ({ id: d.id, name: d.name }));
  }

  /* ---------- 讀取：把所有表組裝成前端的 DATA 形狀 ---------- */
  async function loadAll() {
    const out = {};
    for (const c of COLLECTIONS) {
      let q = sb.from(c.table).select('*');
      if (c.order) q = q.order(c.order, { ascending: !c.desc });
      const { data, error } = await q;
      if (error) throw new Error(`讀取 ${c.table} 失敗：${error.message}`);
      const list = (data || []).map(c.fromRow);

      /* 組裝巢狀子表 */
      if (c.children && list.length) {
        for (const ch of c.children) {
          let cq = sb.from(ch.table).select('*');
          if (ch.order) cq = cq.order(ch.order, { ascending: true });
          const { data: crows, error: cerr } = await cq;
          if (cerr) throw new Error(`讀取 ${ch.table} 失敗：${cerr.message}`);
          const byParent = {};
          (crows || []).forEach(r => {
            const pid = r[ch.parentField];
            (byParent[pid] = byParent[pid] || []).push(r);
          });
          list.forEach(item => {
            const rows = byParent[item.id] || [];
            if (ch.isMap) item[ch.listField] = ch.intoMap(rows);
            else if (ch.isStringList) item[ch.listField] = ch.intoList(rows);
            else item[ch.listField] = rows.map(ch.fromRow);
          });
        }
      }
      out[c.key] = list;
    }
    takeSnapshot(out);
    return out;
  }

  /* ---------- 寫入：只同步有變動的集合 ---------- */
  function takeSnapshot(data) {
    snapshot = {};
    COLLECTIONS.forEach(c => { snapshot[c.key] = JSON.stringify(data[c.key] || []); });
  }

  function changedCollections(data) {
    return COLLECTIONS.filter(c => JSON.stringify(data[c.key] || []) !== snapshot[c.key]);
  }

  /* full=true：整批覆蓋（只有首次匯入與「重設為種子資料」用得到）。
     平時一律走逐列比對——詳見下方 isDirty 的說明。 */
  async function syncCollection(c, list, full) {
    list = list || [];
    const ids = list.map(x => x.id).filter(Boolean);

    /* ⚠ 為什麼不能整批 upsert／整批刪除：
       記憶體裡的 DATA 是「本頁載入當下」的快照。整批寫回去，等於拿舊版本
       蓋掉別人在這之間的修改，而且 upsert 不會報錯——改一筆的波及範圍是整張表。
       刪除同理：別人新增的列不在我的 list 裡，整批刪除會把它當成「已移除」清掉。
       所以：只寫「我改過的列」，只刪「我手上有、而我把它拿掉的列」。 */
    const prevSig = new Map();
    if (!full) {
      try {
        JSON.parse(snapshot[c.key] || '[]').forEach((item, i) => {
          if (item && item.id) prevSig.set(item.id, JSON.stringify(item) + '\u0000' + i);
        });
      } catch (e) { /* '__none__'：沒有可比對的基準，當成全部變動 */ }
    }
    /* 簽章帶索引：有些 toRow 會把索引寫成 sort_order（例如 roles），
       只比物件內容的話，兩筆對調位置不會被偵測到。 */
    const isDirty = (item, i) =>
      full || prevSig.size === 0 || prevSig.get(item.id) !== JSON.stringify(item) + '\u0000' + i;

    const dirtyRows = [], dirtyIds = [], dirtyParents = [];
    list.forEach((item, i) => {
      if (!isDirty(item, i)) return;
      dirtyRows.push(c.toRow(item, i));
      dirtyParents.push(item);
      if (item.id) dirtyIds.push(item.id);
    });

    const { data: existing, error: exErr } = await sb.from(c.table).select('id');
    if (exErr) throw new Error(`讀取 ${c.table} 既有資料失敗：${exErr.message}`);
    const existingIds = (existing || []).map(r => r.id);

    if (c.appendOnly) {
      /* 僅新增：積分紀錄、操作留痕、通知都是不可竄改的歷程，只補上新列 */
      const fresh = list.filter(x => x.id && !existingIds.includes(x.id));
      if (fresh.length) {
        const rows = fresh.map((item, i) => c.toRow(item, i));
        const { error } = await sb.from(c.table).insert(rows);
        if (error) throw new Error(`寫入 ${c.table} 失敗：${error.message}`);
      }
    } else {
      /* 一般集合：刪除已消失的列，再 upsert */
      if (!c.noDelete) {
        /* 只刪「我原本有、現在拿掉」的列；別人新增的不在我的快照裡，不會被誤刪 */
        const toDelete = (full || prevSig.size === 0)
          ? existingIds.filter(id => !ids.includes(id))
          : [...prevSig.keys()].filter(id => !ids.includes(id) && existingIds.includes(id));
        if (toDelete.length) {
          const { error } = await sb.from(c.table).delete().in('id', toDelete);
          if (error) throw new Error(`刪除 ${c.table} 失敗：${error.message}`);
        }
      }
      if (dirtyRows.length) {
        const { error } = await sb.from(c.table).upsert(dirtyRows, { onConflict: 'id' });
        if (error) throw new Error(`寫入 ${c.table} 失敗：${error.message}`);
      }
    }

    /* 子表 */
    if (c.children) {
      for (const ch of c.children) {
        /* 子表內容是父層物件的一部分（例如 staff.assignments），
           父層沒變＝子表也沒變，不必重寫——否則一位同工改電話，
           會把全部同工的部門指派整批刪掉重建。 */
        let rows = [];
        dirtyParents.forEach(parent => {
          const val = parent[ch.listField];
          if (ch.isMap || ch.isStringList) rows = rows.concat(ch.toRows(val, parent));
          else rows = rows.concat((val || []).map((x, i) => ch.toRow(x, i, parent)));
        });
        if (c.appendOnly) {
          /* 已讀紀錄只會增加，用 ignoreDuplicates 避免重複插入 */
          if (rows.length) {
            const { error } = await sb.from(ch.table).upsert(rows, { ignoreDuplicates: true });
            if (error) throw new Error(`寫入 ${ch.table} 失敗：${error.message}`);
          }
        } else if (ch.valueField) {
          /* 值列表型子表（角色能力、到隊日、已讀）：只刪真正被移除的、只加真正新增的。
             ⚠️ 絕對不能「先刪光再重寫」——role_caps 存的是權限本身，
                刪光的瞬間就會失去 manage_roles，後續插入必被 RLS 擋下。 */
          if (dirtyIds.length) {
            const { data: cur, error: curErr } = await sb.from(ch.table)
              .select(`${ch.parentField},${ch.valueField}`).in(ch.parentField, dirtyIds);
            if (curErr) throw new Error(`讀取 ${ch.table} 失敗：${curErr.message}`);
            const keyOf = r => r[ch.parentField] + '\u0000' + r[ch.valueField];
            const wantKeys = new Set(rows.map(keyOf));
            const haveKeys = new Set((cur || []).map(keyOf));
            const toRemove = (cur || []).filter(r => !wantKeys.has(keyOf(r)));
            const toAdd = rows.filter(r => !haveKeys.has(keyOf(r)));
            for (const r of toRemove) {
              const { error } = await sb.from(ch.table).delete()
                .eq(ch.parentField, r[ch.parentField]).eq(ch.valueField, r[ch.valueField]);
              if (error) throw new Error(`刪除 ${ch.table} 失敗：${error.message}`);
            }
            if (toAdd.length) {
              const { error } = await sb.from(ch.table).insert(toAdd);
              if (error) throw new Error(`寫入 ${ch.table} 失敗：${error.message}`);
            }
          } else if (rows.length) {
            const { error } = await sb.from(ch.table).insert(rows);
            if (error) throw new Error(`寫入 ${ch.table} 失敗：${error.message}`);
          }
        } else {
          /* 其餘子表：整批重寫（不涉及權限，先清掉該父層的再插入） */
          if (dirtyIds.length) {
            const { error: delErr } = await sb.from(ch.table).delete().in(ch.parentField, dirtyIds);
            if (delErr) throw new Error(`清除 ${ch.table} 失敗：${delErr.message}`);
          }
          if (rows.length) {
            const { error } = await sb.from(ch.table).insert(rows);
            if (error) throw new Error(`寫入 ${ch.table} 失敗：${error.message}`);
          }
        }
      }
    }
  }

  /* opts.full：整批覆蓋。只有首次匯入與「重設為種子資料」會用，
     平時一定要走逐列比對，否則會蓋掉別人的修改（見 syncCollection）。 */
  async function saveAll(data, opts) {
    const full = !!(opts && opts.full);
    const changed = full ? COLLECTIONS.slice() : changedCollections(data);
    if (!changed.length) return { changed: [] };
    for (const c of changed) {
      await syncCollection(c, data[c.key], full);
      snapshot[c.key] = JSON.stringify(data[c.key] || []);
    }
    return { changed: changed.map(c => c.key) };
  }

  /* ---------- 首次匯入／修補：把種子資料推上雲端 ----------
     同時檢查第一張與最後一張表：只有前者有資料時代表上次匯入中斷，
     這種情況也要補完，否則會永久卡在半套資料。 */
  async function seedIfEmpty(seedData) {
    const first = await sb.from('departments').select('id', { count: 'exact', head: true });
    const last = await sb.from('planbook').select('id', { count: 'exact', head: true });
    if (first.error) throw new Error(`檢查資料庫狀態失敗：${first.error.message}`);
    if (last.error) throw new Error(`檢查資料庫狀態失敗：${last.error.message}`);
    const complete = (first.count || 0) > 0 && (last.count || 0) > 0;
    if (complete) return false;

    /* 營隊場次必須先存在，其他表都參照它 */
    await sb.from('camp_sessions').upsert(
      [{ id: 'current', name: '2026 暑期營隊' }], { onConflict: 'id' });

    /* 種子資料裡的示範帳號不可覆蓋雲端的真實登入帳號 */
    const payload = Object.assign({}, seedData);
    const live = await sb.from('accounts').select('*');
    if (live.data && live.data.length) {
      payload.accounts = live.data.map(r => ({
        id: r.id, authUserId: r.auth_user_id, staffId: r.staff_id,
        label: r.label || '', roleId: r.role_id, status: r.status,
        email: r.email || '', requestedIdentity: r.requested_identity || null,
        requestedNote: r.requested_note || '', requestedAt: r.requested_at || null,
        requestedDepartments: r.requested_departments || []
      }));
    }

    await saveAll(payload, { full: true });   // 首次匯入：整批寫入
    return true;
  }

  return {
    init, isEnabled, client,
    getSession, signIn, signUp, signOut, loadMyAccount, requestAccess, departmentList,
    loadAll, saveAll, seedIfEmpty, takeSnapshot,
    COLLECTIONS
  };
})();
