/* ═══════════════════════════════════════════════════════════
   PGOS — Personal Growth Operating System  |  app.js
   Architecture: IIFE-module pattern with Event Bus pub/sub
   ═══════════════════════════════════════════════════════════ */

'use strict';

/* ─────────────────────────────────────────────────────────
   MODULE 0 — Event Bus (Pub/Sub)
───────────────────────────────────────────────────────── */
const EventBus = (() => {
  const listeners = {};
  return {
    on(event, fn) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(fn);
    },
    off(event, fn) {
      if (!listeners[event]) return;
      listeners[event] = listeners[event].filter(f => f !== fn);
    },
    emit(event, data) {
      (listeners[event] || []).forEach(fn => {
        try { fn(data); } catch (e) { console.error(`EventBus error on "${event}":`, e); }
      });
    }
  };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 1 — Default State & Schema
───────────────────────────────────────────────────────── */
const DEFAULT_STATE = {
  schema_version: 6,
  settings: { theme: 'dark', ai_api_key: '' },
  user: { name: 'User', focus_score: 0, current_streak: 0 },
  design_tokens: {
    primary: '#06b6d4', secondary: '#a855f7', success: '#10b981',
    warning: '#f59e0b', danger: '#ef4444', bg: '#0f172a',
    surface: '#18181b', border: 'rgba(255,255,255,0.08)'
  },
  goals: [],
  projects: [],
  tasks: [],
  habits: [],
  skills: [],
  notes: [],
  journal: {},
  time_blocks: [],
  achievements: [],
  pomodoro_stats: { total: 0, today: 0, week: 0, completion_rate: 0 },
  task_categories: ['Work', 'Learning', 'Health', 'Personal', 'Social', 'Creative', 'Admin'],
  undo_stack: [],
  redo_stack: []
};

/* ─────────────────────────────────────────────────────────
   MODULE 2 — Local Storage Manager (FIXED)
───────────────────────────────────────────────────────── */
const StorageManager = (() => {
  const KEY = 'pgos_state';
  const BACKUP_PREFIX = 'pgos_backup_';
  let state = null;

  // FIX: Move history tracking out of the saved state to prevent exponential string bloat
  const undoStack = [];
  const redoStack = [];

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Schema migration — preserve ALL user data, just patch missing fields
        state = parsed;
        state.schema_version = 6;
        // Ensure all required arrays/objects exist without wiping existing data
        ['goals','projects','tasks','habits','skills','notes','achievements','time_blocks'].forEach(k => {
          if (!Array.isArray(state[k])) state[k] = [];
        });
        if (!state.journal || typeof state.journal !== 'object') state.journal = {};
        if (!state.pomodoro_stats) state.pomodoro_stats = deepClone(DEFAULT_STATE.pomodoro_stats);
        if (!state.settings) state.settings = deepClone(DEFAULT_STATE.settings);
        if (!state.user) state.user = deepClone(DEFAULT_STATE.user);
        if (!Array.isArray(state.task_categories)) state.task_categories = deepClone(DEFAULT_STATE.task_categories);
        // Migrate existing tasks to have productivity fields
        state.tasks.forEach(t => {
          if (!t.productivity) t.productivity = 'unset';
          if (!t.category) t.category = '';
          if (!t.completed_at) t.completed_at = '';
        });
        // Clean up legacy embedded stacks if they exist
        delete state.undo_stack;
        delete state.redo_stack;
        save(); // persist any patched fields
      } else {
        // Brand new user — start completely empty
        state = deepClone(DEFAULT_STATE);
        delete state.undo_stack;
        delete state.redo_stack;
        save();
      }
    } catch (e) {
      console.error('PGOS: State load failed. Attempting backup restore…', e);
      // Try to restore from the most recent daily backup before giving up
      const backupKeys = Object.keys(localStorage)
        .filter(k => k.startsWith(BACKUP_PREFIX))
        .sort()
        .reverse();
      for (const bk of backupKeys) {
        try {
          const backup = JSON.parse(localStorage.getItem(bk));
          if (backup) {
            state = backup;
            state.schema_version = 6;
            ['goals','projects','tasks','habits','skills','notes','achievements','time_blocks'].forEach(k => {
              if (!Array.isArray(state[k])) state[k] = [];
            });
            if (!state.journal) state.journal = {};
            if (!state.pomodoro_stats) state.pomodoro_stats = deepClone(DEFAULT_STATE.pomodoro_stats);
            if (!Array.isArray(state.task_categories)) state.task_categories = deepClone(DEFAULT_STATE.task_categories);
            state.tasks.forEach(t => {
              if (!t.productivity) t.productivity = 'unset';
              if (!t.category) t.category = '';
            });
            delete state.undo_stack;
            delete state.redo_stack;
            save();
            console.warn('PGOS: Restored from backup:', bk);
            return state;
          }
        } catch (_) { /* try next backup */ }
      }
      // Absolute last resort — empty state, no fake data
      state = deepClone(DEFAULT_STATE);
      delete state.undo_stack;
      delete state.redo_stack;
      save();
    }
    return state;
  }

  function save() {
    try {
      const serialized = JSON.stringify(state);
      localStorage.setItem(KEY, serialized);
      // Rolling daily backup — overwrite today's backup with current state each save
      const today = new Date().toISOString().split('T')[0];
      const backupKey = `${BACKUP_PREFIX}${today}`;
      localStorage.setItem(backupKey, serialized);
      // Prune backups older than 14 days (keep more history)
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 14);
      Object.keys(localStorage)
        .filter(k => k.startsWith(BACKUP_PREFIX))
        .forEach(k => {
          const d = k.replace(BACKUP_PREFIX, '');
          if (new Date(d) < cutoff) localStorage.removeItem(k);
        });
    } catch (e) {
      if (e.name === 'QuotaExceededError') {
        // Quota exceeded — prune old backups and retry
        console.warn('PGOS: Storage quota exceeded. Pruning old backups…');
        Object.keys(localStorage)
          .filter(k => k.startsWith(BACKUP_PREFIX))
          .sort()
          .slice(0, -3) // keep only 3 most recent backups
          .forEach(k => localStorage.removeItem(k));
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {
          console.error('PGOS: Could not save even after pruning. Data may be at risk.');
        }
      } else {
        console.error('PGOS: State save failed.', e);
      }
    }
  }

  function getState() { return state; }

  // Change mutate to accept a second parameter
  function mutate(mutatorFn, skipUndo = false) {
    if (!skipUndo) {
      if (undoStack.length >= 20) undoStack.shift();
      undoStack.push(deepClone(state));
      redoStack.length = 0;
    }
    mutatorFn(state);
    save();
    EventBus.emit('state:changed', state);
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(deepClone(state));
    const prev = undoStack.pop();
    state = prev;
    save();
    EventBus.emit('state:changed', state);
    ToastManager.show('Undo successful', 'info');
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(deepClone(state));
    const next = redoStack.pop();
    state = next;
    save();
    EventBus.emit('state:changed', state);
    ToastManager.show('Redo successful', 'info');
  }

  function genId(prefix = 'id') {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function todayStr() {
    return new Date().toISOString().split('T')[0];
  }

  return { load, save, getState, mutate, undo, redo, genId, todayStr, deepClone };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 3 — Toast Manager
───────────────────────────────────────────────────────── */
const ToastManager = (() => {
  function show(message, type = 'info', duration = 3000) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icons = { success: '✓', error: '✕', info: 'ℹ' };
    toast.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), duration);
  }
  return { show };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 4 — Router
───────────────────────────────────────────────────────── */
const Router = (() => {
  let currentView = 'today';

  function navigate(viewName) {
    // Deactivate all views & nav items
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

    const targetView = document.getElementById(`view-${viewName}`);
    const targetNav = document.querySelector(`.nav-item[data-view="${viewName}"]`);

    if (!targetView) return;
    targetView.classList.add('active');
    if (targetNav) targetNav.classList.add('active');

    currentView = viewName;
    EventBus.emit('view:changed', viewName);
  }

  function init() {
    document.querySelectorAll('.nav-item[data-view]').forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        navigate(link.dataset.view);
      });
    });
    navigate('today');
  }

  return { init, navigate, getCurrent: () => currentView };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 5 — Theme Manager
───────────────────────────────────────────────────────── */
const ThemeManager = (() => {
  function init() {
    const state = StorageManager.getState();
    applyTheme(state.settings.theme || 'dark');

    document.getElementById('theme-toggle').addEventListener('click', toggle);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const darkIcon = document.getElementById('theme-icon-dark');
    const lightIcon = document.getElementById('theme-icon-light');
    if (theme === 'light') {
      darkIcon.style.display = 'none';
      lightIcon.style.display = 'block';
    } else {
      darkIcon.style.display = 'block';
      lightIcon.style.display = 'none';
    }
  }

  function toggle() {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    StorageManager.mutate(s => { s.settings.theme = next; });
  }

  return { init };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 6 — Greeting & Header
───────────────────────────────────────────────────────── */
const GreetingModule = (() => {
  function getGreeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Good Morning';
    if (h < 17) return 'Good Afternoon';
    if (h < 21) return 'Good Evening';
    return 'Good Night';
  }

  function init() {
    const state = StorageManager.getState();
    const name = state.user.name || 'User';
    const now = new Date();
    const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const dateStr = `${days[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}`;

    const greetEl = document.getElementById('greeting-text');
    const dateEl = document.getElementById('greeting-date');
    if (greetEl) greetEl.textContent = `${getGreeting()}, ${name}`;
    if (dateEl) dateEl.textContent = dateStr;
  }

  function updateDock() {
    const state = StorageManager.getState();
    const usernameEl = document.getElementById('dock-username');
    const focusEl = document.getElementById('focus-score-val');
    const streakEl = document.getElementById('streak-val');
    const avatarEl = document.getElementById('sidebar-avatar');
    if (usernameEl) usernameEl.textContent = state.user.name;
    if (focusEl) focusEl.textContent = state.user.focus_score;
    if (streakEl) streakEl.textContent = state.user.current_streak;
    if (avatarEl) avatarEl.textContent = (state.user.name || 'U')[0].toUpperCase();
  }

  return { init, updateDock };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 7 — Today OS View
───────────────────────────────────────────────────────── */
const TodayModule = (() => {
  const today = StorageManager.todayStr();

  function render() {
    const state = StorageManager.getState();
    renderHighlight(state);
    renderTimeBlocks(state);
    renderTodayHabits(state);
    renderTimeline(state);
    updateTaskCount(state);
    updateSubtitle(state);
  }

  function renderHighlight(state) {
    const journal = state.journal[today];
    const highlightId = journal?.daily_highlight;
    let task = state.tasks.find(t => t.id === highlightId && !t.archived);
    if (!task) task = state.tasks.find(t => t.status !== 'done' && !t.archived);

    const titleEl = document.getElementById('highlight-title');
    const metaEl = document.getElementById('highlight-meta');
    const fillEl = document.getElementById('highlight-fill');

    if (task) {
      if (titleEl) titleEl.textContent = task.title;
      if (metaEl) {
        const proj = state.projects.find(p => p.id === task.linked_proj_id);
        metaEl.textContent = `${proj ? proj.title : 'No Project'} · Est. ${task.est_time}min · Delay: ${task.delay_days}d`;
      }
      const pct = task.act_time && task.est_time ? Math.min(100, Math.round((task.act_time / task.est_time) * 100)) : 0;
      if (fillEl) fillEl.style.width = pct + '%';
    } else {
      if (titleEl) titleEl.textContent = 'No tasks for today. Add one!';
      if (metaEl) metaEl.textContent = '';
      if (fillEl) fillEl.style.width = '0%';
    }
  }

  function renderTimeBlocks(state) {
    const list = document.getElementById('time-blocks-list');
    if (!list) return;
    const blocks = state.time_blocks || [];
    if (!blocks.length) {
      list.innerHTML = '<div class="empty-state" style="padding:20px">No time blocks.</div>';
      return;
    }
    list.innerHTML = blocks.map(b => `
      <div class="time-block-item" style="justify-content: space-between;">
        <div style="display: flex; align-items: center; gap: 10px;">
            <span class="block-time">${b.start}–${b.end}</span>
            <span class="block-label">${b.label}</span>
            <span class="block-dur">${calcDuration(b.start, b.end)}</span>
        </div>
        <button class="btn-danger btn-sm" data-delete-tb="${b.id}" style="padding: 2px 6px;">✕</button>
      </div>
    `).join('');

    // Attach delete listeners
    list.querySelectorAll('[data-delete-tb]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idToDelete = e.target.getAttribute('data-delete-tb');
        StorageManager.mutate(s => {
          s.time_blocks = s.time_blocks.filter(tb => tb.id !== idToDelete);
        });
        render(); // Re-render the today view
        ToastManager.show('Time block removed', 'info');
      });
    });
  }

  function calcDuration(start, end) {
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) return '';
    return mins >= 60 ? `${Math.floor(mins/60)}h ${mins%60 ? (mins%60)+'m' : ''}`.trim() : `${mins}m`;
  }

  function renderTodayHabits(state) {
    const list = document.getElementById('today-habits-list');
    if (!list) return;
    const habits = state.habits.filter(h => !h.archived);
    if (!habits.length) {
      list.innerHTML = '<div class="empty-state" style="padding:20px">No habits yet.</div>';
      return;
    }
    list.innerHTML = habits.map(h => {
      const done = h.history[today];
      return `
        <div class="habit-check-item">
          <div class="habit-checkbox ${done ? 'checked' : ''}" data-habit-id="${h.id}" title="${done ? 'Mark undone' : 'Mark done'}"></div>
          <span>${h.title}</span>
          <span style="margin-left:auto;font-size:0.72rem;color:var(--text-muted)">${h.trigger_habit}</span>
        </div>`;
    }).join('');

    list.querySelectorAll('.habit-checkbox').forEach(cb => {
      cb.addEventListener('click', () => {
        const hid = cb.dataset.habitId;
        StorageManager.mutate(s => {
          const habit = s.habits.find(h => h.id === hid);
          if (!habit) return;
          if (habit.history[today]) {
            delete habit.history[today];
          } else {
            habit.history[today] = true;
          }
        });
        render();
        ToastManager.show('Habit updated!', 'success');
        EventBus.emit('habits:updated');
      });
    });
  }

  function renderTimeline(state) {
    const container = document.getElementById('today-timeline');
    if (!container) return;
    const blocks = [...(state.time_blocks || [])].sort((a, b) => a.start.localeCompare(b.start));
    if (!blocks.length) {
      container.innerHTML = '<div class="empty-state" style="padding:20px">Add time blocks to see your day.</div>';
      return;
    }
    let html = '';
    blocks.forEach((b, i) => {
      html += `
        <div class="timeline-item">
          <div class="timeline-dot"></div>
          <div class="timeline-time">${b.start}</div>
          <div class="timeline-label">${b.label}</div>
        </div>`;
      if (i < blocks.length - 1) html += '<div class="timeline-connector"></div>';
    });
    container.innerHTML = html;
  }

  function updateTaskCount(state) {
    const count = state.tasks.filter(t => t.status !== 'done' && !t.archived).length;
    const badge = document.getElementById('today-task-count');
    if (badge) badge.textContent = count;
  }

  function updateSubtitle(state) {
    const el = document.getElementById('today-subtitle');
    if (!el) return;
    const journal = state.journal[today];
    if (journal) {
      el.textContent = `Energy: ${journal.energy || '—'} · Mood: ${journal.mood || '—'}`;
    } else {
      el.textContent = 'Your execution environment.';
    }
  }

  function init() {
    render();
    document.getElementById('add-time-block-btn')?.addEventListener('click', () => {
      ModalManager.openGeneric('Add Time Block', buildTimeBlockForm(null), data => {
        StorageManager.mutate(s => {
          s.time_blocks.push({
            id: StorageManager.genId('tb'),
            label: data.label || 'Block',
            start: data.start || '09:00',
            end: data.end || '10:00',
            color: 'primary'
          });
        });
        render();
        ToastManager.show('Time block added!', 'success');
      });
    });

    EventBus.on('state:changed', render);
  }

  function buildTimeBlockForm(block) {
    return `
      <div class="form-group">
        <label class="form-label">Label</label>
        <input class="form-input" name="label" value="${block?.label || ''}" placeholder="e.g. Deep Work Study" />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Start</label>
          <input class="form-input" type="time" name="start" value="${block?.start || '09:00'}" />
        </div>
        <div class="form-group">
          <label class="form-label">End</label>
          <input class="form-input" type="time" name="end" value="${block?.end || '10:00'}" />
        </div>
      </div>`;
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 8 — Dashboard Module
───────────────────────────────────────────────────────── */
const DashboardModule = (() => {
  function render() {
    const state = StorageManager.getState();
    renderKPIs(state);
    renderGoalVelocity(state);
    renderStudentTab(state);
    renderRadarChart(state);
    renderPieChart(state, 'pie-chart', 'pie-legend');
    renderHabitHeatmap(state);
    renderForecastChart(state, 'forecast-chart');
  }

  function renderKPIs(state) {
    const grid = document.getElementById('kpi-grid');
    if (!grid) return;
    const today = StorageManager.todayStr();
    const totalTasks = state.tasks.filter(t => !t.archived).length;
    const doneTasks = state.tasks.filter(t => t.status === 'done' && !t.archived).length;
    const habitsDoneToday = state.habits.filter(h => h.history[today]).length;
    const totalHabits = state.habits.filter(h => !h.archived).length;
    const studyHours = state.journal[today]?.time_audit?.study || 0;
    const kpis = [
      { label: 'Focus Score', value: state.user.focus_score, unit: '/100', change: '+3 this week', pos: true },
      { label: 'Active Streak', value: state.user.current_streak, unit: ' days', change: '🔥 Keep going!', pos: true },
      { label: 'Tasks Done', value: doneTasks, unit: `/${totalTasks}`, change: `${Math.round(doneTasks/Math.max(totalTasks,1)*100)}% complete`, pos: doneTasks > 0 },
      { label: 'Habits Today', value: habitsDoneToday, unit: `/${totalHabits}`, change: habitsDoneToday === totalHabits ? '✅ All done!' : `${totalHabits - habitsDoneToday} remaining`, pos: habitsDoneToday === totalHabits },
      { label: 'Study Hours', value: studyHours, unit: 'h', change: 'Today\'s log', pos: studyHours >= 4 },
      { label: 'Pomodoros', value: state.pomodoro_stats?.today || 0, unit: ' today', change: `${state.pomodoro_stats?.total || 0} total`, pos: true }
    ];
    grid.innerHTML = kpis.map(k => `
      <div class="kpi-card">
        <div class="kpi-value">${k.value}<span style="font-size:1rem;font-weight:600;color:var(--text-muted)">${k.unit}</span></div>
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-change ${k.pos ? 'pos' : 'neg'}">${k.change}</div>
      </div>`).join('');
  }

  function renderGoalVelocity(state) {
    const list = document.getElementById('goal-velocity-list');
    if (!list) return;
    const goals = state.goals.filter(g => !g.archived);
    if (!goals.length) { list.innerHTML = '<div class="empty-state">No goals yet.</div>'; return; }
    const colors = ['linear-gradient(90deg,#06b6d4,#a855f7)', 'linear-gradient(90deg,#10b981,#06b6d4)', 'linear-gradient(90deg,#f59e0b,#ef4444)'];
    list.innerHTML = goals.map((g, i) => `
      <div class="goal-velocity-item">
        <div class="gv-header">
          <span class="gv-title">${g.title}</span>
          <span class="gv-pct">${g.progress}%</span>
        </div>
        <div class="gv-bar"><div class="gv-fill" style="width:${g.progress}%;background:${colors[i % colors.length]}"></div></div>
        <div class="gv-date">Target: ${g.velocity_expected_date || 'No date'}</div>
      </div>`).join('');
  }

  function renderStudentTab(state) {
    const statsGrid = document.getElementById('student-stats-grid');
    const pomoStats = document.getElementById('pomodoro-stats');
    const subjectList = document.getElementById('subject-progress-list');

    const today = StorageManager.todayStr();
    const studyToday = state.journal[today]?.time_audit?.study || 0;
    const weekStudy = Object.values(state.journal).reduce((acc, j) => acc + (j.time_audit?.study || 0), 0);

    if (statsGrid) {
      const cards = [
        { icon: '📚', val: studyToday + 'h', lbl: 'Study Today' },
        { icon: '📅', val: weekStudy + 'h', lbl: 'Study This Week' },
        { icon: '🍅', val: state.pomodoro_stats?.today || 0, lbl: 'Pomodoros Today' },
        { icon: '🎯', val: state.pomodoro_stats?.completion_rate + '%' || '0%', lbl: 'Completion Rate' }
      ];
      statsGrid.innerHTML = cards.map(c => `
        <div class="student-stat-card">
          <div class="stat-icon">${c.icon}</div>
          <div class="stat-val">${c.val}</div>
          <div class="stat-lbl">${c.lbl}</div>
        </div>`).join('');
    }

    if (pomoStats) {
      const ps = state.pomodoro_stats || {};
      const statItems = [
        { val: ps.today || 0, lbl: 'Today' },
        { val: ps.week || 0, lbl: 'This Week' },
        { val: ps.total || 0, lbl: 'All Time' },
        { val: (ps.completion_rate || 0) + '%', lbl: 'Completion' }
      ];
      pomoStats.innerHTML = statItems.map(s => `
        <div class="pomo-stat">
          <div class="pomo-val">${s.val}</div>
          <div class="pomo-lbl">${s.lbl}</div>
        </div>`).join('');
    }

    if (subjectList) {
      // Show skills the user has actually added, or an empty state
      const skills = state.skills ? state.skills.filter(s => !s.archived) : [];
      if (!skills.length) {
        subjectList.innerHTML = '<div class="empty-state" style="padding:12px;font-size:0.82rem">No skills added yet. Add skills to track progress here.</div>';
      } else {
        const colors = ['#06b6d4', '#a855f7', '#10b981', '#f59e0b', '#ef4444'];
        subjectList.innerHTML = skills.map((s, i) => `
          <div class="subject-item">
            <span class="subject-name">${s.title}</span>
            <div class="subject-bar-track">
              <div class="subject-bar-fill" style="width:${s.progress || 0}%;background:${colors[i % colors.length]}"></div>
            </div>
            <span class="subject-pct">${s.progress || 0}%</span>
          </div>`).join('');
      }
    }
  }

  function renderRadarChart(state) {
    const canvas = document.getElementById('radar-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) / 2 - 30;
    const labels = ['Health', 'Learning', 'Career', 'Social', 'Finance', 'Mindset'];
    const areaMap = { health: 0, learning: 1, career: 2, social: 3, finance: 4, mindset: 5 };
    const N = labels.length;

    // Derive values from user's goals by area (0–1 scale from goal progress)
    const totals = new Array(N).fill(0);
    const counts = new Array(N).fill(0);
    (state.goals || []).filter(g => !g.archived).forEach(g => {
      const idx = areaMap[g.area];
      if (idx !== undefined) {
        totals[idx] += (g.progress || 0) / 100;
        counts[idx]++;
      }
    });
    const values = totals.map((t, i) => counts[i] > 0 ? t / counts[i] : 0);

    // If no data at all, show placeholder text
    const hasAnyData = values.some(v => v > 0);

    // Draw grid circles
    for (let r = 1; r <= 4; r++) {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= N; i++) {
        const angle = (i / N) * Math.PI * 2 - Math.PI / 2;
        const x = cx + (R * r / 4) * Math.cos(angle);
        const y = cy + (R * r / 4) * Math.sin(angle);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // Draw axes
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 1;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * Math.cos(angle), cy + R * Math.sin(angle));
      ctx.stroke();
    }

    if (hasAnyData) {
      // Draw filled area
      ctx.beginPath();
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      grad.addColorStop(0, 'rgba(6,182,212,0.5)');
      grad.addColorStop(1, 'rgba(168,85,247,0.2)');
      for (let i = 0; i <= N; i++) {
        const angle = ((i % N) / N) * Math.PI * 2 - Math.PI / 2;
        const v = values[i % N];
        const x = cx + R * v * Math.cos(angle);
        const y = cy + R * v * Math.sin(angle);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Dots
      for (let i = 0; i < N; i++) {
        const angle = (i / N) * Math.PI * 2 - Math.PI / 2;
        const vx = cx + R * values[i] * Math.cos(angle);
        const vy = cy + R * values[i] * Math.sin(angle);
        ctx.beginPath();
        ctx.arc(vx, vy, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#06b6d4';
        ctx.fill();
      }
    } else {
      // No data — show placeholder message in centre
      ctx.fillStyle = 'rgba(100,116,139,0.5)';
      ctx.font = '12px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add goals by life area to see your radar', cx, cy);
    }

    // Labels always visible
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2 - Math.PI / 2;
      const lx = cx + (R + 18) * Math.cos(angle);
      const ly = cy + (R + 18) * Math.sin(angle);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], lx, ly);
    }
  }

  function renderPieChart(state, canvasId, legendId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const today = StorageManager.todayStr();
    const audit = state.journal[today]?.time_audit || {};
    const total = Object.values(audit).reduce((a, b) => a + b, 0) || 1;
    const colors = { study: '#06b6d4', college: '#a855f7', gym: '#10b981', leisure: '#f59e0b', other: '#64748b' };
    const entries = Object.entries(audit).filter(([, v]) => v > 0);

    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    let startAngle = -Math.PI / 2;
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 10;

    entries.forEach(([key, val]) => {
      const slice = (val / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, startAngle, startAngle + slice);
      ctx.closePath();
      ctx.fillStyle = colors[key] || '#64748b';
      ctx.fill();
      ctx.strokeStyle = 'var(--bg, #0f172a)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Label
      const midAngle = startAngle + slice / 2;
      const lx = cx + (R * 0.65) * Math.cos(midAngle);
      const ly = cy + (R * 0.65) * Math.sin(midAngle);
      if (slice > 0.3) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.round(val * 10) / 10}h`, lx, ly);
      }
      startAngle += slice;
    });

    // Donut hole
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface') || '#18181b';
    ctx.fill();

    const legend = document.getElementById(legendId);
    if (legend) {
      legend.innerHTML = entries.map(([k, v]) => `
        <div class="legend-item">
          <div class="legend-dot" style="background:${colors[k] || '#64748b'}"></div>
          <span>${k} (${v}h)</span>
        </div>`).join('');
    }
  }

  function renderHabitHeatmap(state) {
    const el = document.getElementById('habit-heatmap');
    if (!el) return;
    const today = new Date();
    let html = '';
    for (let w = 51; w >= 0; w--) {
      for (let d = 0; d < 7; d++) {
        const date = new Date(today);
        date.setDate(date.getDate() - (w * 7 + (6 - d)));
        const key = date.toISOString().split('T')[0];
        const count = state.habits.filter(h => h.history[key]).length;
        const total = state.habits.filter(h => !h.archived).length || 1;
        const ratio = count / total;
        const level = ratio === 0 ? 0 : ratio < 0.34 ? 1 : ratio < 0.67 ? 2 : ratio < 1 ? 3 : 4;
        html += `<div class="hm-cell" data-level="${level}" title="${key}: ${count}/${total} habits"></div>`;
      }
    }
    el.innerHTML = html;
  }

  function renderForecastChart(state, canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const goals = state.goals.filter(g => !g.archived);
    if (!goals.length) return;

    const padL = 40, padR = 20, padT = 20, padB = 30;
    const gW = W - padL - padR, gH = H - padT - padB;
    const weeks = 12;
    const stepX = gW / (weeks - 1);

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (gH / 4) * i;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + gW, y); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '9px system-ui'; ctx.textAlign = 'right';
      ctx.fillText(`${100 - i * 25}%`, padL - 4, y + 3);
    }

    const colors = ['#06b6d4', '#a855f7', '#10b981'];
    goals.forEach((g, gi) => {
      const startPct = Math.max(0, g.progress - 10);
      const endPct = Math.min(100, g.progress + (100 - g.progress) * 0.6);
      const points = Array.from({ length: weeks }, (_, i) => {
        const noise = (Math.random() - 0.5) * 4;
        const pct = startPct + (endPct - startPct) * (i / (weeks - 1)) + noise;
        return { x: padL + i * stepX, y: padT + gH - (Math.min(100, Math.max(0, pct)) / 100) * gH };
      });

      const grad = ctx.createLinearGradient(padL, padT, padL + gW, padT);
      grad.addColorStop(0, colors[gi % colors.length] + '33');
      grad.addColorStop(1, colors[gi % colors.length] + '00');

      // Fill
      ctx.beginPath();
      ctx.moveTo(padL, padT + gH);
      points.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(padL + gW, padT + gH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Line
      ctx.beginPath();
      points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.strokeStyle = colors[gi % colors.length];
      ctx.lineWidth = 2;
      ctx.stroke();

      // Label
      ctx.fillStyle = colors[gi % colors.length];
      ctx.font = 'bold 10px system-ui';
      ctx.textAlign = 'left';
      const last = points[points.length - 1];
      ctx.fillText(g.title.slice(0, 16) + '…', last.x - 60, last.y - 8);
    });
  }

  function initTabs() {
    document.querySelectorAll('#view-dashboard .tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#view-dashboard .tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#view-dashboard .tab-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        const panel = document.getElementById(`tab-${btn.dataset.tab}`);
        if (panel) panel.classList.add('active');
        render();
      });
    });
  }

  function init() {
    initTabs();
    render();
    EventBus.on('view:changed', v => { if (v === 'dashboard') render(); });
    EventBus.on('state:changed', () => {
      if (Router.getCurrent() === 'dashboard') render();
    });
  }

  return { init, render, renderPieChart, renderHabitHeatmap, renderForecastChart };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 9 — Goals Module
───────────────────────────────────────────────────────── */
const GoalsModule = (() => {
  function render() {
    const state = StorageManager.getState();
    const list = document.getElementById('goals-list');
    if (!list) return;
    const goals = state.goals.filter(g => !g.archived);
    if (!goals.length) {
      list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🎯</div><p>No goals yet. Create your first goal!</p></div>`;
      return;
    }
    list.innerHTML = goals.map(g => {
      const linkedProjects = state.projects.filter(p => p.linked_goal_id === g.id && !p.archived);
      return `
        <div class="goal-card">
          <div class="goal-card-header">
            <span class="goal-area-badge">${g.area || 'General'}</span>
            <div class="goal-title">${g.title}</div>
          </div>
          ${g.description ? `<p style="font-size:0.82rem;color:var(--text-muted);margin:8px 0 0;">${g.description}</p>` : ''}
          <div class="goal-progress-section">
            <div class="goal-prog-row">
              <span style="font-size:0.78rem;color:var(--text-muted)">Progress</span>
              <span class="goal-prog-pct">${g.progress}%</span>
            </div>
            <div class="goal-prog-bar"><div class="goal-prog-fill" style="width:${g.progress}%"></div></div>
            <div class="goal-velocity-date" style="margin-top:6px">Target: ${g.velocity_expected_date || 'No date set'}</div>
          </div>
          ${linkedProjects.length ? `<div class="linked-projects">${linkedProjects.map(p => `<span class="linked-badge">📁 ${p.title}</span>`).join('')}</div>` : ''}
          <div class="goal-actions">
            <button class="btn-ghost btn-sm" data-edit-goal="${g.id}">✏️ Edit</button>
            <button class="btn-ghost btn-sm" data-progress-goal="${g.id}">📊 Update Progress</button>
            <button class="btn-danger" data-archive-goal="${g.id}">Archive</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('[data-edit-goal]').forEach(btn => {
      btn.addEventListener('click', () => editGoal(btn.dataset.editGoal));
    });
    list.querySelectorAll('[data-progress-goal]').forEach(btn => {
      btn.addEventListener('click', () => updateProgress(btn.dataset.progressGoal));
    });
    list.querySelectorAll('[data-archive-goal]').forEach(btn => {
      btn.addEventListener('click', () => {
        StorageManager.mutate(s => {
          const g = s.goals.find(x => x.id === btn.dataset.archiveGoal);
          if (g) g.archived = true;
        });
        ToastManager.show('Goal archived', 'info');
      });
    });
  }

  function editGoal(id) {
    const state = StorageManager.getState();
    const g = state.goals.find(x => x.id === id);
    if (!g) return;
    const areas = ['learning', 'health', 'career', 'finance', 'social', 'mindset', 'creativity', 'other'];
    ModalManager.openGeneric('Edit Goal', `
      <div class="form-group"><label class="form-label">Title</label>
        <input class="form-input" name="title" value="${g.title}" /></div>
      <div class="form-group"><label class="form-label">Area</label>
        <select class="form-select" name="area">${areas.map(a => `<option value="${a}" ${g.area===a?'selected':''}>${a}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">Description</label>
        <textarea class="form-input" name="description" rows="3">${g.description || ''}</textarea></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Progress %</label>
          <input class="form-input" type="number" name="progress" min="0" max="100" value="${g.progress}" /></div>
        <div class="form-group"><label class="form-label">Target Date</label>
          <input class="form-input" type="date" name="velocity_expected_date" value="${g.velocity_expected_date || ''}" /></div>
      </div>`,
      data => {
        StorageManager.mutate(s => {
          const goal = s.goals.find(x => x.id === id);
          if (!goal) return;
          goal.title = data.title || goal.title;
          goal.area = data.area;
          goal.description = data.description;
          goal.progress = Math.min(100, Math.max(0, parseInt(data.progress) || 0));
          goal.velocity_expected_date = data.velocity_expected_date;
        });
        ToastManager.show('Goal updated!', 'success');
      });
  }

  function updateProgress(id) {
    const state = StorageManager.getState();
    const g = state.goals.find(x => x.id === id);
    if (!g) return;
    ModalManager.openGeneric('Update Progress', `
      <div class="form-group"><label class="form-label">Current Progress: <strong>${g.progress}%</strong></label>
        <input class="form-input" type="range" name="progress" min="0" max="100" value="${g.progress}" oninput="this.nextElementSibling.textContent=this.value+'%'" />
        <div style="text-align:center;font-size:1.2rem;font-weight:700;color:var(--primary);margin-top:8px">${g.progress}%</div>
      </div>`,
      data => {
        StorageManager.mutate(s => {
          const goal = s.goals.find(x => x.id === id);
          if (goal) goal.progress = parseInt(data.progress);
        });
        ToastManager.show('Progress updated!', 'success');
        if (parseInt(data.progress) === 100) {
          ToastManager.show('🎉 Goal completed! Outstanding work!', 'success', 5000);
        }
      });
  }

  function addGoal() {
    const areas = ['learning', 'health', 'career', 'finance', 'social', 'mindset', 'creativity', 'other'];
    ModalManager.openGeneric('New Goal', `
      <div class="form-group"><label class="form-label">Goal Title</label>
        <input class="form-input" name="title" placeholder="e.g. Crack GATE CSE 2026" /></div>
      <div class="form-group"><label class="form-label">Life Area</label>
        <select class="form-select" name="area">${areas.map(a => `<option value="${a}">${a}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">Description</label>
        <textarea class="form-input" name="description" rows="2" placeholder="What does success look like?"></textarea></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Initial Progress %</label>
          <input class="form-input" type="number" name="progress" value="0" min="0" max="100" /></div>
        <div class="form-group"><label class="form-label">Target Date</label>
          <input class="form-input" type="date" name="velocity_expected_date" /></div>
      </div>`,
      data => {
        if (!data.title?.trim()) { ToastManager.show('Title is required', 'error'); return; }
        StorageManager.mutate(s => {
          s.goals.push({
            id: StorageManager.genId('g'), title: data.title.trim(),
            area: data.area, description: data.description,
            progress: parseInt(data.progress) || 0,
            velocity_expected_date: data.velocity_expected_date, archived: false
          });
        });
        ToastManager.show('Goal created!', 'success');
      });
  }

  function init() {
    render();
    document.getElementById('add-goal-btn')?.addEventListener('click', addGoal);
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'goals') render(); });
    EventBus.on('view:changed', v => { if (v === 'goals') render(); });
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 10 — Projects Module
───────────────────────────────────────────────────────── */
const ProjectsModule = (() => {
  function render() {
    const state = StorageManager.getState();
    const list = document.getElementById('projects-list');
    if (!list) return;
    const projects = state.projects.filter(p => !p.archived);
    if (!projects.length) {
      list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📁</div><p>No projects yet.</p></div>`;
      return;
    }
    list.innerHTML = projects.map(p => {
      const goal = state.goals.find(g => g.id === p.linked_goal_id);
      const tasks = state.tasks.filter(t => t.linked_proj_id === p.id && !t.archived);
      const done = tasks.filter(t => t.status === 'done').length;
      return `
        <div class="project-card">
          <div class="project-header">
            <div class="project-status-dot ${p.status}"></div>
            <div class="project-title">${p.title}</div>
            <span class="badge badge-${p.status === 'active' ? 'success' : p.status === 'completed' ? 'primary' : 'warning'}">${p.status}</span>
          </div>
          ${goal ? `<div class="project-goal-link">🎯 ${goal.title}</div>` : ''}
          ${p.description ? `<p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:10px">${p.description}</p>` : ''}
          <div class="project-task-count">✅ ${done}/${tasks.length} tasks done</div>
          <div class="goal-actions" style="margin-top:12px">
            <button class="btn-ghost btn-sm" data-edit-proj="${p.id}">✏️ Edit</button>
            <button class="btn-danger" data-archive-proj="${p.id}">Archive</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('[data-edit-proj]').forEach(btn =>
      btn.addEventListener('click', () => editProject(btn.dataset.editProj)));
    list.querySelectorAll('[data-archive-proj]').forEach(btn =>
      btn.addEventListener('click', () => {
        StorageManager.mutate(s => {
          const p = s.projects.find(x => x.id === btn.dataset.archiveProj);
          if (p) p.archived = true;
        });
        ToastManager.show('Project archived', 'info');
      }));
  }

  function editProject(id) {
    const state = StorageManager.getState();
    const p = state.projects.find(x => x.id === id);
    if (!p) return;
    const goals = state.goals.filter(g => !g.archived);
    ModalManager.openGeneric('Edit Project', `
      <div class="form-group"><label class="form-label">Title</label>
        <input class="form-input" name="title" value="${p.title}" /></div>
      <div class="form-group"><label class="form-label">Linked Goal</label>
        <select class="form-select" name="linked_goal_id">
          <option value="">— No Goal —</option>
          ${goals.map(g => `<option value="${g.id}" ${p.linked_goal_id===g.id?'selected':''}>${g.title}</option>`).join('')}
        </select></div>
      <div class="form-group"><label class="form-label">Status</label>
        <select class="form-select" name="status">
          ${['active','paused','completed'].map(s => `<option value="${s}" ${p.status===s?'selected':''}>${s}</option>`).join('')}
        </select></div>
      <div class="form-group"><label class="form-label">Description</label>
        <textarea class="form-input" name="description" rows="2">${p.description || ''}</textarea></div>`,
      data => {
        StorageManager.mutate(s => {
          const proj = s.projects.find(x => x.id === id);
          if (!proj) return;
          proj.title = data.title || proj.title;
          proj.linked_goal_id = data.linked_goal_id;
          proj.status = data.status;
          proj.description = data.description;
        });
        ToastManager.show('Project updated!', 'success');
      });
  }

  function addProject() {
    const state = StorageManager.getState();
    const goals = state.goals.filter(g => !g.archived);
    ModalManager.openGeneric('New Project', `
      <div class="form-group"><label class="form-label">Project Title</label>
        <input class="form-input" name="title" placeholder="e.g. Computer Networks Revision" /></div>
      <div class="form-group"><label class="form-label">Linked Goal</label>
        <select class="form-select" name="linked_goal_id">
          <option value="">— No Goal —</option>
          ${goals.map(g => `<option value="${g.id}">${g.title}</option>`).join('')}
        </select></div>
      <div class="form-group"><label class="form-label">Description</label>
        <textarea class="form-input" name="description" rows="2"></textarea></div>`,
      data => {
        if (!data.title?.trim()) { ToastManager.show('Title required', 'error'); return; }
        StorageManager.mutate(s => {
          s.projects.push({
            id: StorageManager.genId('p'), title: data.title.trim(),
            linked_goal_id: data.linked_goal_id, status: 'active',
            description: data.description, archived: false
          });
        });
        ToastManager.show('Project created!', 'success');
      });
  }

  function init() {
    render();
    document.getElementById('add-project-btn')?.addEventListener('click', addProject);
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'projects') render(); });
    EventBus.on('view:changed', v => { if (v === 'projects') render(); });
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 11 — Tasks Module
───────────────────────────────────────────────────────── */
const TasksModule = (() => {
  let activeFilter = 'all';

  function render() {
    const state = StorageManager.getState();
    const tree = document.getElementById('task-tree');
    if (!tree) return;
    let tasks = state.tasks.filter(t => !t.archived);
    if (activeFilter !== 'all') tasks = tasks.filter(t => t.status === activeFilter);
    if (!tasks.length) {
      tree.innerHTML = `<div class="empty-state"><div class="empty-state-icon">✅</div><p>No tasks ${activeFilter !== 'all' ? 'with status "' + activeFilter + '"' : 'yet'}.</p></div>`;
      return;
    }
    tree.innerHTML = tasks.map(t => renderTask(t, state)).join('');
    attachTaskHandlers(state);
  }

  function renderTask(t, state) {
    const proj = state.projects.find(p => p.id === t.linked_proj_id);
    const isChecked = t.status === 'done';
    const delayHtml = t.delay_days > 0 ? `<span class="task-delay">⏰ ${t.delay_days}d delay</span>` : '';
    const prodMap = { productive: { label: '✅ Productive', cls: 'prod-productive' }, unproductive: { label: '❌ Unproductive', cls: 'prod-unproductive' }, unset: { label: '◌ Tag it', cls: 'prod-unset' } };
    const prod = prodMap[t.productivity || 'unset'];
    const categoryHtml = t.category ? `<span class="task-tag task-category-tag">🏷 ${t.category}</span>` : '';
    const productivityHtml = `<span class="task-prod-badge ${prod.cls}" data-prod-toggle="${t.id}" title="Click to change">${prod.label}</span>`;
    const subtasksHtml = t.subtasks?.length ? `
      <div class="subtask-indent" style="margin-top:8px">
        ${t.subtasks.map(st => `
          <div class="task-item" style="background:var(--surface-2);margin-bottom:4px">
            <div class="task-check ${st.done ? 'checked' : ''}" data-subtask-id="${st.id}" data-task-id="${t.id}"></div>
            <div class="task-body"><div class="task-title">${st.title}</div></div>
          </div>`).join('')}
      </div>` : '';

    return `
      <div class="task-item ${isChecked ? 'done' : ''}" data-task-id="${t.id}">
        <div class="task-check ${isChecked ? 'checked' : ''}" data-toggle-task="${t.id}"></div>
        <div class="task-body">
          <div class="task-title">${t.title}</div>
          <div class="task-meta">
            ${proj ? `<span class="task-tag" style="background:var(--secondary-dim);color:var(--secondary)">📁 ${proj.title}</span>` : ''}
            ${categoryHtml}
            ${(t.tags || []).map(tag => `<span class="task-tag">${tag}</span>`).join('')}
            ${delayHtml}
            ${t.est_time ? `<span class="task-time">⏱ ${t.est_time}min</span>` : ''}
            <span class="badge badge-${t.status === 'done' ? 'success' : t.status === 'in_progress' ? 'primary' : 'warning'}">${t.status.replace('_', ' ')}</span>
            ${productivityHtml}
          </div>
        </div>
        <div class="task-actions">
          <button class="task-action-btn" data-focus-task="${t.id}" title="Focus">⚡</button>
          <button class="task-action-btn" data-edit-task="${t.id}" title="Edit">✏️</button>
          <button class="task-action-btn" data-archive-task="${t.id}" title="Archive">🗑️</button>
        </div>
      </div>
      ${subtasksHtml}`;
  }

  function attachTaskHandlers(state) {
    document.querySelectorAll('[data-toggle-task]').forEach(el => {
      el.addEventListener('click', () => toggleTask(el.dataset.toggleTask));
    });
    document.querySelectorAll('[data-edit-task]').forEach(el => {
      el.addEventListener('click', e => { e.stopPropagation(); editTask(el.dataset.editTask); });
    });
    document.querySelectorAll('[data-archive-task]').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        StorageManager.mutate(s => {
          const t = s.tasks.find(x => x.id === el.dataset.archiveTask);
          if (t) t.archived = true;
        });
        ToastManager.show('Task archived', 'info');
      });
    });
    document.querySelectorAll('[data-focus-task]').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        const task = state.tasks.find(t => t.id === el.dataset.focusTask);
        if (task) FocusMode.start(task);
      });
    });
    document.querySelectorAll('[data-subtask-id]').forEach(el => {
      el.addEventListener('click', () => {
        const { subtaskId, taskId } = el.dataset;
        StorageManager.mutate(s => {
          const task = s.tasks.find(t => t.id === taskId);
          const sub = task?.subtasks?.find(st => st.id === subtaskId);
          if (sub) sub.done = !sub.done;
        });
      });
    });
    // Productivity toggle — cycles unset → productive → unproductive → unset
    document.querySelectorAll('[data-prod-toggle]').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        const id = el.dataset.prodToggle;
        StorageManager.mutate(s => {
          const t = s.tasks.find(x => x.id === id);
          if (!t) return;
          const cycle = { unset: 'productive', productive: 'unproductive', unproductive: 'unset' };
          t.productivity = cycle[t.productivity || 'unset'];
        });
        ToastManager.show('Productivity tag updated', 'success');
      });
    });
  }

  function toggleTask(id) {
    StorageManager.mutate(s => {
      const t = s.tasks.find(x => x.id === id);
      if (!t) return;
      if (t.status === 'done') { t.status = 'todo'; t.completed_at = ''; }
      else if (t.status === 'todo') { t.status = 'in_progress'; }
      else { t.status = 'done'; t.completed_at = StorageManager.todayStr(); }
    });
    ToastManager.show('Task status updated', 'success');
  }

  function editTask(id) {
    const state = StorageManager.getState();
    const t = state.tasks.find(x => x.id === id);
    if (!t) return;
    const projects = state.projects.filter(p => !p.archived);
    const statuses = ['todo', 'in_progress', 'done'];
    const categories = state.task_categories || [];
    ModalManager.openGeneric('Edit Task', `
      <div class="form-group"><label class="form-label">Title</label>
        <input class="form-input" name="title" value="${t.title}" /></div>
      <div class="form-group"><label class="form-label">Project</label>
        <select class="form-select" name="linked_proj_id">
          <option value="">— No Project —</option>
          ${projects.map(p => `<option value="${p.id}" ${t.linked_proj_id===p.id?'selected':''}>${p.title}</option>`).join('')}
        </select></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Status</label>
          <select class="form-select" name="status">${statuses.map(s => `<option value="${s}" ${t.status===s?'selected':''}>${s}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Est. Time (min)</label>
          <input class="form-input" type="number" name="est_time" value="${t.est_time || ''}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Productivity</label>
          <select class="form-select" name="productivity">
            <option value="unset" ${(t.productivity||'unset')==='unset'?'selected':''}>◌ Not Tagged</option>
            <option value="productive" ${t.productivity==='productive'?'selected':''}>✅ Productive</option>
            <option value="unproductive" ${t.productivity==='unproductive'?'selected':''}>❌ Unproductive</option>
          </select></div>
        <div class="form-group"><label class="form-label">Category</label>
          <input class="form-input" name="category" value="${t.category || ''}" list="category-list-edit" placeholder="e.g. Work, Learning…" />
          <datalist id="category-list-edit">${categories.map(c => `<option value="${c}">`).join('')}</datalist>
        </div>
      </div>
      <div class="form-group"><label class="form-label">Tags (comma-separated)</label>
        <input class="form-input" name="tags" value="${(t.tags || []).join(', ')}" placeholder="@Laptop, @Deep-Work" /></div>`,
      data => {
        StorageManager.mutate(s => {
          const task = s.tasks.find(x => x.id === id);
          if (!task) return;
          task.title = data.title || task.title;
          task.linked_proj_id = data.linked_proj_id;
          task.status = data.status;
          if (data.status === 'done' && !task.completed_at) task.completed_at = StorageManager.todayStr();
          task.est_time = parseInt(data.est_time) || task.est_time;
          task.productivity = data.productivity || 'unset';
          task.category = data.category?.trim() || '';
          // Auto-save new custom category
          if (task.category && !s.task_categories.includes(task.category)) {
            s.task_categories.push(task.category);
          }
          task.tags = data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
        });
        ToastManager.show('Task updated!', 'success');
      });
  }

  function addTask(prefillProjectId) {
    const state = StorageManager.getState();
    const projects = state.projects.filter(p => !p.archived);
    const categories = state.task_categories || [];
    const today = StorageManager.todayStr();
    ModalManager.openGeneric('New Task', `
      <div class="form-group"><label class="form-label">Task Title</label>
        <input class="form-input" name="title" placeholder="e.g. Review Subnetting" autofocus /></div>
      <div class="form-group"><label class="form-label">Project</label>
        <select class="form-select" name="linked_proj_id">
          <option value="">— No Project —</option>
          ${projects.map(p => `<option value="${p.id}" ${prefillProjectId===p.id?'selected':''}>${p.title}</option>`).join('')}
        </select></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Est. Time (min)</label>
          <input class="form-input" type="number" name="est_time" value="60" /></div>
        <div class="form-group"><label class="form-label">Start Date</label>
          <input class="form-input" type="date" name="started_at" value="${today}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Productivity</label>
          <select class="form-select" name="productivity">
            <option value="unset">◌ Not Tagged</option>
            <option value="productive">✅ Productive</option>
            <option value="unproductive">❌ Unproductive</option>
          </select></div>
        <div class="form-group"><label class="form-label">Category</label>
          <input class="form-input" name="category" list="category-list-add" placeholder="e.g. Work, Learning…" />
          <datalist id="category-list-add">${categories.map(c => `<option value="${c}">`).join('')}</datalist>
        </div>
      </div>
      <div class="form-group"><label class="form-label">Tags</label>
        <input class="form-input" name="tags" placeholder="@Laptop, @Deep-Work" /></div>`,
      data => {
        if (!data.title?.trim()) { ToastManager.show('Title required', 'error'); return; }
        const createdAt = today;
        const startedAt = data.started_at || today;
        const delayDays = Math.max(0, Math.round((new Date(startedAt) - new Date(createdAt)) / 86400000));
        StorageManager.mutate(s => {
          const cat = data.category?.trim() || '';
          if (cat && !s.task_categories.includes(cat)) s.task_categories.push(cat);
          s.tasks.push({
            id: StorageManager.genId('t'), title: data.title.trim(),
            linked_proj_id: data.linked_proj_id, tags: data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
            created_at: createdAt, started_at: startedAt,
            delay_days: delayDays, est_time: parseInt(data.est_time) || 60,
            act_time: 0, status: 'todo', archived: false, subtasks: [],
            productivity: data.productivity || 'unset',
            category: cat,
            completed_at: ''
          });
        });
        ToastManager.show('Task created!', 'success');
      });
  }

  function initFilters() {
    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeFilter = btn.dataset.filter;
        render();
      });
    });
  }

  function init() {
    render();
    initFilters();
    document.getElementById('add-task-btn')?.addEventListener('click', () => addTask());
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'tasks') render(); });
    EventBus.on('view:changed', v => { if (v === 'tasks') render(); });
    return { addTask };
  }

  return { init, render, addTask };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 12 — Habits Module
───────────────────────────────────────────────────────── */
const HabitsModule = (() => {
  function render() {
    const state = StorageManager.getState();
    const list = document.getElementById('habits-list');
    if (!list) return;
    const habits = state.habits.filter(h => !h.archived);
    if (!habits.length) {
      list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚡</div><p>No habits yet. Build your first!</p></div>`;
      return;
    }
    const today = StorageManager.todayStr();
    list.innerHTML = habits.map(h => {
      const last30 = getLast30(h);
      const streak = calcStreak(h);
      return `
        <div class="habit-card">
          <div class="habit-header">
            <div class="habit-title">${h.title}</div>
            <span class="habit-trigger">⏰ ${h.trigger_habit}</span>
            <span class="habit-streak-badge">🔥 ${streak}d streak</span>
          </div>
          <div class="habit-mini-heatmap">
            ${last30.map(d => `<div class="habit-mini-cell ${h.history[d] ? 'active' : ''}" title="${d}"></div>`).join('')}
          </div>
          <div class="goal-actions" style="margin-top:12px">
            <button class="btn-ghost btn-sm" data-edit-habit="${h.id}">✏️ Edit</button>
            <button class="btn-danger" data-archive-habit="${h.id}">Archive</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('[data-edit-habit]').forEach(btn =>
      btn.addEventListener('click', () => editHabit(btn.dataset.editHabit)));
    list.querySelectorAll('[data-archive-habit]').forEach(btn =>
      btn.addEventListener('click', () => {
        StorageManager.mutate(s => {
          const h = s.habits.find(x => x.id === btn.dataset.archiveHabit);
          if (h) h.archived = true;
        });
        ToastManager.show('Habit archived', 'info');
      }));
  }

  function getLast30(habit) {
    const dates = [];
    const today = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push(d.toISOString().split('T')[0]);
    }
    return dates;
  }

  function calcStreak(habit) {
    let streak = 0;
    const today = new Date();
    for (let i = 0; i < 365; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split('T')[0];
      if (habit.history[key]) { streak++; } else { break; }
    }
    return streak;
  }

  function editHabit(id) {
    const state = StorageManager.getState();
    const h = state.habits.find(x => x.id === id);
    if (!h) return;
    ModalManager.openGeneric('Edit Habit', `
      <div class="form-group"><label class="form-label">Habit Title</label>
        <input class="form-input" name="title" value="${h.title}" /></div>
      <div class="form-group"><label class="form-label">Trigger (when do you do this?)</label>
        <input class="form-input" name="trigger_habit" value="${h.trigger_habit}" placeholder="e.g. Post-College, Morning" /></div>`,
      data => {
        StorageManager.mutate(s => {
          const habit = s.habits.find(x => x.id === id);
          if (!habit) return;
          habit.title = data.title || habit.title;
          habit.trigger_habit = data.trigger_habit || habit.trigger_habit;
        });
        ToastManager.show('Habit updated!', 'success');
      });
  }

  function addHabit() {
    ModalManager.openGeneric('New Habit', `
      <div class="form-group"><label class="form-label">Habit Title</label>
        <input class="form-input" name="title" placeholder="e.g. Morning Meditation" /></div>
      <div class="form-group"><label class="form-label">Trigger</label>
        <input class="form-input" name="trigger_habit" placeholder="e.g. Post-Breakfast" /></div>`,
      data => {
        if (!data.title?.trim()) { ToastManager.show('Title required', 'error'); return; }
        StorageManager.mutate(s => {
          s.habits.push({
            id: StorageManager.genId('h'), title: data.title.trim(),
            trigger_habit: data.trigger_habit || 'Daily', history: {}, archived: false, streak: 0
          });
        });
        ToastManager.show('Habit created!', 'success');
      });
  }

  function init() {
    render();
    document.getElementById('add-habit-btn')?.addEventListener('click', addHabit);
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'habits') render(); });
    EventBus.on('view:changed', v => { if (v === 'habits') render(); });
    EventBus.on('habits:updated', render);
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 13 — Calendar Module
───────────────────────────────────────────────────────── */
const CalendarModule = (() => {
  let currentYear = new Date().getFullYear();
  let currentMonth = new Date().getMonth();

  function render() {
    renderMonthCalendar();
    renderLifeHeatmap();
  }

  function renderMonthCalendar() {
    const label = document.getElementById('cal-month-label');
    const grid = document.getElementById('calendar-grid');
    if (!grid) return;
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    if (label) label.textContent = `${months[currentMonth]} ${currentYear}`;

    const state = StorageManager.getState();
    const today = new Date();
    const firstDay = new Date(currentYear, currentMonth, 1).getDay();
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const dayLabels = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

    let html = dayLabels.map(d => `<div class="cal-day-label">${d}</div>`).join('');
    for (let i = 0; i < firstDay; i++) html += '<div class="cal-day other-month"></div>';

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${currentYear}-${String(currentMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const isToday = d === today.getDate() && currentMonth === today.getMonth() && currentYear === today.getFullYear();
      const hasTask = state.tasks.some(t => t.started_at === dateStr && !t.archived);
      html += `<div class="cal-day ${isToday ? 'today' : ''} ${hasTask ? 'has-task' : ''}" title="${dateStr}">${d}</div>`;
    }
    grid.innerHTML = html;
  }

  function renderLifeHeatmap() {
    const el = document.getElementById('life-heatmap');
    if (!el) return;
    const state = StorageManager.getState();
    const today = new Date();
    let html = '';
    for (let w = 51; w >= 0; w--) {
      for (let d = 0; d < 7; d++) {
        const date = new Date(today);
        date.setDate(date.getDate() - (w * 7 + (6 - d)));
        const key = date.toISOString().split('T')[0];
        const hasJournal = !!state.journal[key];
        const habitCount = state.habits.filter(h => h.history[key]).length;
        const taskDone = state.tasks.filter(t => t.status === 'done' && t.started_at === key).length;
        const activity = (hasJournal ? 1 : 0) + Math.min(habitCount, 2) + Math.min(taskDone, 1);
        const level = Math.min(4, activity);
        html += `<div class="hm-cell" data-level="${level}" title="${key}"></div>`;
      }
    }
    el.innerHTML = html;
  }

  function init() {
    render();
    document.getElementById('cal-prev')?.addEventListener('click', () => {
      currentMonth--;
      if (currentMonth < 0) { currentMonth = 11; currentYear--; }
      renderMonthCalendar();
    });
    document.getElementById('cal-next')?.addEventListener('click', () => {
      currentMonth++;
      if (currentMonth > 11) { currentMonth = 0; currentYear++; }
      renderMonthCalendar();
    });
    EventBus.on('view:changed', v => { if (v === 'calendar') render(); });
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 14 — Knowledge Vault Module
───────────────────────────────────────────────────────── */
const KnowledgeModule = (() => {
  let activeNoteId = null;

  function render() {
    const state = StorageManager.getState();
    renderNoteList(state);
    renderAchievements(state);
    populateNoteSelects(state);
  }

  function renderNoteList(state) {
    const list = document.getElementById('note-list');
    if (!list) return;
    const notes = (state.notes || []).filter(n => !n.archived);
    if (!notes.length) {
      list.innerHTML = `<div style="font-size:0.8rem;color:var(--text-muted);padding:12px">No notes yet.</div>`;
      return;
    }
    list.innerHTML = notes.map(n => `
      <div class="note-list-item ${activeNoteId === n.id ? 'active' : ''}" data-note-id="${n.id}">
        <div class="note-item-title">${n.title || 'Untitled'}</div>
        <div class="note-item-date">${n.updated_at || n.created_at || ''}</div>
      </div>`).join('');

    list.querySelectorAll('[data-note-id]').forEach(el =>
      el.addEventListener('click', () => openNote(el.dataset.noteId)));
  }

  function openNote(id) {
    const state = StorageManager.getState();
    const note = state.notes.find(n => n.id === id);
    if (!note) return;
    activeNoteId = id;
    document.getElementById('note-editor-empty').style.display = 'none';
    document.getElementById('note-editor').style.display = 'flex';
    document.getElementById('note-title-input').value = note.title || '';
    document.getElementById('note-body-input').value = note.body || '';
    renderNoteList(state);
    renderMarkdownPreview(note.body || '');
  }

  function renderMarkdownPreview(md) {
    const preview = document.getElementById('note-preview');
    if (!preview) return;
    // Simple markdown render
    let html = md
      .replace(/^# (.+)$/gm, '<h1 style="font-size:1.3rem;font-weight:700;margin:8px 0">$1</h1>')
      .replace(/^## (.+)$/gm, '<h2 style="font-size:1.1rem;font-weight:700;margin:6px 0;color:var(--primary)">$1</h2>')
      .replace(/^### (.+)$/gm, '<h3 style="font-size:0.95rem;font-weight:700;margin:4px 0">$1</h3>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code style="background:var(--surface-3);padding:1px 4px;border-radius:3px;font-family:var(--font-mono);font-size:0.85em">$1</code>')
      .replace(/^- (.+)$/gm, '<li style="margin-left:16px">$1</li>')
      .replace(/\n/g, '<br>');
    preview.innerHTML = html;
  }

  function saveActiveNote() {
    if (!activeNoteId) return;
    const title = document.getElementById('note-title-input')?.value || '';
    const body = document.getElementById('note-body-input')?.value || '';
    const linkedGoal = document.getElementById('note-link-goal')?.value || '';
    const linkedProject = document.getElementById('note-link-project')?.value || '';
    StorageManager.mutate(s => {
      const note = s.notes.find(n => n.id === activeNoteId);
      if (!note) return;
      note.title = title;
      note.body = body;
      note.linked_goal_id = linkedGoal;
      note.linked_project_id = linkedProject;
      note.updated_at = StorageManager.todayStr();
    });
    renderMarkdownPreview(body);
    renderNoteList(StorageManager.getState());
    ToastManager.show('Note saved!', 'success');
  }

  function addNote() {
    StorageManager.mutate(s => {
      const note = {
        id: StorageManager.genId('n'), title: 'Untitled Note',
        body: '', linked_goal_id: '', linked_project_id: '',
        created_at: StorageManager.todayStr(), updated_at: StorageManager.todayStr(), archived: false
      };
      if (!s.notes) s.notes = [];
      s.notes.push(note);
      activeNoteId = note.id;
    });
    render();
    openNote(activeNoteId);
  }

  function populateNoteSelects(state) {
    const goalSel = document.getElementById('note-link-goal');
    const projSel = document.getElementById('note-link-project');
    if (goalSel) {
      goalSel.innerHTML = '<option value="">Link to Goal…</option>' +
        state.goals.filter(g => !g.archived).map(g => `<option value="${g.id}">${g.title}</option>`).join('');
    }
    if (projSel) {
      projSel.innerHTML = '<option value="">Link to Project…</option>' +
        state.projects.filter(p => !p.archived).map(p => `<option value="${p.id}">${p.title}</option>`).join('');
    }
  }

  function renderAchievements(state) {
    const el = document.getElementById('achievement-timeline');
    if (!el) return;
    const achievements = [...(state.achievements || [])].reverse();
    if (!achievements.length) { el.innerHTML = '<div style="font-size:0.8rem;color:var(--text-muted);padding:12px">No achievements yet.</div>'; return; }
    el.innerHTML = achievements.map(a => `
      <div class="achievement-item">
        <div class="ach-icon">${a.icon}</div>
        <div class="ach-body">
          <div class="ach-title">${a.title}</div>
          <div class="ach-date">${a.date}</div>
        </div>
      </div>`).join('');
  }

  function init() {
    render();
    document.getElementById('add-note-btn')?.addEventListener('click', addNote);

    // Auto-save note on input
    document.getElementById('note-body-input')?.addEventListener('input', e => {
      renderMarkdownPreview(e.target.value);
    });
    document.getElementById('note-body-input')?.addEventListener('blur', saveActiveNote);
    document.getElementById('note-title-input')?.addEventListener('blur', saveActiveNote);

    EventBus.on('view:changed', v => { if (v === 'knowledge') render(); });
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'knowledge') render(); });

    document.getElementById('note-body-input')?.addEventListener('blur', saveActiveNote);
    document.getElementById('note-title-input')?.addEventListener('blur', saveActiveNote);

    // --- NEW FIX: Catch page refreshes and tab closes ---
    window.addEventListener('beforeunload', () => {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.id === 'note-body-input' || activeEl.id === 'note-title-input')) {
        saveActiveNote();
      }
    });
    // ----------------------------------------------------
    
    EventBus.on('view:changed', v => { if (v === 'knowledge') render(); });
    // ...
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 15 — Analytics Module (Productivity Insights)
───────────────────────────────────────────────────────── */
const AnalyticsModule = (() => {
  let activePeriod = 'day';

  // ── Date helpers ──────────────────────────────────────
  function getDateRange(period) {
    const today = new Date();
    const todayStr = StorageManager.todayStr();
    if (period === 'day') return { start: todayStr, end: todayStr };
    if (period === 'week') {
      const start = new Date(today);
      start.setDate(today.getDate() - today.getDay()); // Sunday
      return { start: start.toISOString().split('T')[0], end: todayStr };
    }
    if (period === 'month') {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      return { start: start.toISOString().split('T')[0], end: todayStr };
    }
    return { start: todayStr, end: todayStr };
  }

  function inRange(dateStr, start, end) {
    return dateStr >= start && dateStr <= end;
  }

  // ── Core stats computation ────────────────────────────
  function computeStats(state, period) {
    const { start, end } = getDateRange(period);
    // Use completed_at if available, else started_at for done tasks
    const tasks = state.tasks.filter(t => !t.archived && t.status === 'done' && inRange(t.completed_at || t.started_at, start, end));
    const allPeriodTasks = state.tasks.filter(t => !t.archived && inRange(t.started_at, start, end));

    const productive = tasks.filter(t => t.productivity === 'productive');
    const unproductive = tasks.filter(t => t.productivity === 'unproductive');
    const untagged = tasks.filter(t => !t.productivity || t.productivity === 'unset');

    // Time in minutes
    const prodTime = productive.reduce((a, t) => a + (t.act_time || t.est_time || 0), 0);
    const unprodTime = unproductive.reduce((a, t) => a + (t.act_time || t.est_time || 0), 0);
    const totalTime = prodTime + unprodTime;

    // By category
    const byCategory = {};
    tasks.forEach(t => {
      const cat = t.category || 'Uncategorised';
      if (!byCategory[cat]) byCategory[cat] = { productive: 0, unproductive: 0, unset: 0, time: 0 };
      const type = t.productivity || 'unset';
      byCategory[cat][type]++;
      byCategory[cat].time += (t.act_time || t.est_time || 0);
    });

    return { tasks, allPeriodTasks, productive, unproductive, untagged, prodTime, unprodTime, totalTime, byCategory, start, end };
  }

  // ── Summary cards ─────────────────────────────────────
  function renderSummaryCards(stats) {
    const el = document.getElementById('prod-summary-row');
    if (!el) return;
    const pct = stats.totalTime > 0 ? Math.round((stats.prodTime / stats.totalTime) * 100) : 0;
    const cards = [
      { icon: '✅', val: stats.productive.length, sub: 'Productive tasks', color: '#00C896' },
      { icon: '❌', val: stats.unproductive.length, sub: 'Unproductive tasks', color: '#FF4D4D' },
      { icon: '⏱', val: Math.round(stats.prodTime / 60 * 10) / 10 + 'h', sub: 'Productive time', color: '#6C47FF' },
      { icon: '🎯', val: pct + '%', sub: 'Productivity rate', color: '#FFB300' },
      { icon: '🏷', val: stats.tasks.length, sub: 'Tasks completed', color: '#00AEEF' },
      { icon: '◌', val: stats.untagged.length, sub: 'Untagged done tasks', color: '#7B7399' },
    ];
    el.innerHTML = cards.map(c => `
      <div class="prod-summary-card">
        <div class="prod-summary-icon" style="color:${c.color}">${c.icon}</div>
        <div class="prod-summary-val" style="color:${c.color}">${c.val}</div>
        <div class="prod-summary-sub">${c.sub}</div>
      </div>`).join('');
  }

  // ── Split bar ─────────────────────────────────────────
  function renderSplitBar(stats) {
    const bar = document.getElementById('prod-split-bar');
    const labels = document.getElementById('prod-split-labels');
    if (!bar || !labels) return;
    const total = stats.tasks.length || 1;
    const pPct = Math.round((stats.productive.length / total) * 100);
    const uPct = Math.round((stats.unproductive.length / total) * 100);
    const unsetPct = 100 - pPct - uPct;
    document.getElementById('prod-bar-productive').style.width = pPct + '%';
    document.getElementById('prod-bar-unproductive').style.width = uPct + '%';
    labels.innerHTML = `
      <span class="split-label prod">✅ Productive ${pPct}%</span>
      <span class="split-label unprod">❌ Unproductive ${uPct}%</span>
      <span class="split-label unset">◌ Untagged ${unsetPct}%</span>`;
  }

  // ── Category breakdown ────────────────────────────────
  function renderCategoryBreakdown(stats) {
    const el = document.getElementById('category-breakdown');
    if (!el) return;
    const entries = Object.entries(stats.byCategory).sort((a, b) => (b[1].productive + b[1].unproductive + b[1].unset) - (a[1].productive + a[1].unproductive + a[1].unset));
    if (!entries.length) {
      el.innerHTML = '<div class="empty-state" style="padding:20px;font-size:0.82rem">No completed tasks in this period yet.</div>';
      return;
    }
    const maxCount = Math.max(...entries.map(([, v]) => v.productive + v.unproductive + v.unset), 1);
    el.innerHTML = entries.map(([cat, v]) => {
      const total = v.productive + v.unproductive + v.unset;
      const pPct = Math.round((v.productive / total) * 100);
      const uPct = Math.round((v.unproductive / total) * 100);
      const barW = Math.round((total / maxCount) * 100);
      const timeH = Math.round(v.time / 60 * 10) / 10;
      return `
        <div class="cat-breakdown-item">
          <div class="cat-breakdown-header">
            <span class="cat-breakdown-name">🏷 ${cat}</span>
            <span class="cat-breakdown-count">${total} task${total !== 1 ? 's' : ''} · ${timeH}h</span>
          </div>
          <div class="cat-bar-outer">
            <div class="cat-bar-fill" style="width:${barW}%;background:linear-gradient(90deg,#00C896 ${pPct}%,#FF4D4D ${pPct}% ${pPct + uPct}%,#c4bfd8 ${pPct + uPct}%)"></div>
          </div>
          <div class="cat-mini-labels">
            <span style="color:#00C896">✅ ${v.productive}</span>
            <span style="color:#FF4D4D">❌ ${v.unproductive}</span>
            <span style="color:#7B7399">◌ ${v.unset}</span>
          </div>
        </div>`;
    }).join('');
  }

  // ── Productivity by category bar chart ───────────────
  function renderProdByCategoryChart(stats) {
    const canvas = document.getElementById('prod-by-category-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const entries = Object.entries(stats.byCategory);
    if (!entries.length) {
      ctx.fillStyle = '#7B7399'; ctx.font = '12px system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('No data for this period', W / 2, H / 2);
      return;
    }

    const padL = 90, padR = 20, padT = 20, padB = 30;
    const gW = W - padL - padR, gH = H - padT - padB;
    const n = Math.min(entries.length, 7);
    const sliceH = gH / n;
    const maxCount = Math.max(...entries.map(([, v]) => v.productive + v.unproductive + v.unset), 1);

    entries.slice(0, n).forEach(([cat, v], i) => {
      const total = v.productive + v.unproductive + v.unset;
      const y = padT + i * sliceH + sliceH * 0.2;
      const bH = sliceH * 0.55;
      const totalW = (total / maxCount) * gW;
      const prodW = (v.productive / total) * totalW;
      const unprodW = (v.unproductive / total) * totalW;

      // Productive bar
      ctx.fillStyle = '#00C896';
      ctx.fillRect(padL, y, prodW, bH);
      // Unproductive bar
      ctx.fillStyle = '#FF4D4D';
      ctx.fillRect(padL + prodW, y, unprodW, bH);
      // Unset bar
      ctx.fillStyle = 'rgba(124,115,153,0.35)';
      ctx.fillRect(padL + prodW + unprodW, y, totalW - prodW - unprodW, bH);

      // Label
      ctx.fillStyle = '#1A1035';
      ctx.font = '11px system-ui';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const label = cat.length > 12 ? cat.slice(0, 11) + '…' : cat;
      ctx.fillText(label, padL - 6, y + bH / 2);
      // Count
      ctx.fillStyle = '#7B7399';
      ctx.font = '10px system-ui';
      ctx.textAlign = 'left';
      ctx.fillText(total, padL + totalW + 4, y + bH / 2);
    });
  }

  // ── Insights ──────────────────────────────────────────
  function renderInsights(stats, period) {
    const el = document.getElementById('prod-insights-list');
    if (!el) return;
    const insights = [];
    const total = stats.tasks.length;
    const pct = stats.totalTime > 0 ? Math.round((stats.prodTime / stats.totalTime) * 100) : 0;
    const periodLabel = { day: 'today', week: 'this week', month: 'this month' }[period];

    if (total === 0) {
      insights.push({ icon: '📭', text: `No completed tasks ${periodLabel} yet. Start completing tasks and tag them as productive or unproductive to see insights here.`, type: 'neutral' });
    } else {
      if (pct >= 70) insights.push({ icon: '🚀', text: `You were highly productive ${periodLabel} — ${pct}% of your time went to productive tasks. Keep the momentum!`, type: 'success' });
      else if (pct >= 40) insights.push({ icon: '⚡', text: `Your productivity rate is ${pct}% ${periodLabel}. There's room to shift more time to productive tasks.`, type: 'warning' });
      else if (total > 0) insights.push({ icon: '🔴', text: `Only ${pct}% of your completed task time ${periodLabel} was productive. Consider reviewing what's draining your day.`, type: 'danger' });

      if (stats.untagged.length > 0) insights.push({ icon: '🏷', text: `${stats.untagged.length} completed task${stats.untagged.length > 1 ? 's are' : ' is'} still untagged ${periodLabel}. Tag them to improve your insights accuracy.`, type: 'info' });

      // Top productive category
      const catEntries = Object.entries(stats.byCategory);
      const topProd = catEntries.sort((a, b) => b[1].productive - a[1].productive)[0];
      if (topProd && topProd[1].productive > 0) insights.push({ icon: '🌟', text: `"${topProd[0]}" was your most productive category ${periodLabel} with ${topProd[1].productive} productive task${topProd[1].productive > 1 ? 's' : ''}.`, type: 'success' });

      // Top unproductive category
      const topUnprod = catEntries.sort((a, b) => b[1].unproductive - a[1].unproductive)[0];
      if (topUnprod && topUnprod[1].unproductive > 1) insights.push({ icon: '⚠️', text: `"${topUnprod[0]}" had the most unproductive tasks ${periodLabel} (${topUnprod[1].unproductive}). Review if these can be minimised or delegated.`, type: 'warning' });

      // Time insight
      const unprodH = Math.round(stats.unprodTime / 60 * 10) / 10;
      if (unprodH > 1) insights.push({ icon: '⏳', text: `You spent about ${unprodH}h on unproductive tasks ${periodLabel}. Reclaiming even half of that could add ${Math.round(unprodH * 0.5 * 10) / 10}h of focused work.`, type: 'info' });
    }

    el.innerHTML = insights.map(i => `
      <div class="insight-item insight-${i.type}">
        <span class="insight-icon">${i.icon}</span>
        <p class="insight-text">${i.text}</p>
      </div>`).join('');
  }

  // ── Full render ───────────────────────────────────────
  function render() {
    const state = StorageManager.getState();
    const stats = computeStats(state, activePeriod);
    renderSummaryCards(stats);
    renderSplitBar(stats);
    renderCategoryBreakdown(stats);
    renderProdByCategoryChart(stats);
    renderInsights(stats, activePeriod);
    // existing charts
    DashboardModule.renderPieChart(state, 'pie-chart-2', 'pie-legend-2');
    DashboardModule.renderHabitHeatmap(state);
    renderFullHeatmap(state);
    DashboardModule.renderForecastChart(state, 'forecast-chart-2');
    renderFocusLineChart(state);
  }

  function renderFullHeatmap(state) {
    const el = document.getElementById('full-heatmap');
    if (!el) return;
    const today = new Date();
    let html = '';
    for (let w = 51; w >= 0; w--) {
      for (let d = 0; d < 7; d++) {
        const date = new Date(today);
        date.setDate(date.getDate() - (w * 7 + (6 - d)));
        const key = date.toISOString().split('T')[0];
        const count = state.habits.filter(h => h.history[key]).length;
        const total = Math.max(state.habits.filter(h => !h.archived).length, 1);
        const ratio = count / total;
        const level = ratio === 0 ? 0 : ratio < 0.34 ? 1 : ratio < 0.67 ? 2 : ratio < 1 ? 3 : 4;
        html += `<div class="hm-cell" data-level="${level}" title="${key}: ${count}/${total}"></div>`;
      }
    }
    el.innerHTML = html;
  }

  function renderFocusLineChart(state) {
    const canvas = document.getElementById('focus-line-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const padL = 40, padR = 20, padT = 20, padB = 30;
    const gW = W - padL - padR, gH = H - padT - padB;
    const days = 14;

    const scores = Array(days).fill(0);
    scores[scores.length - 1] = state.user.focus_score || 0;

    const stepX = gW / (days - 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    [0, 25, 50, 75, 100].forEach(v => {
      const y = padT + gH - (v / 100) * gH;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + gW, y); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.font = '9px system-ui'; ctx.textAlign = 'right';
      ctx.fillText(v, padL - 4, y + 3);
    });

    const grad = ctx.createLinearGradient(0, padT, 0, padT + gH);
    grad.addColorStop(0, 'rgba(108,71,255,0.35)');
    grad.addColorStop(1, 'rgba(108,71,255,0.02)');

    ctx.beginPath();
    ctx.moveTo(padL, padT + gH);
    scores.forEach((s, i) => {
      const x = padL + i * stepX;
      const y = padT + gH - (s / 100) * gH;
      ctx.lineTo(x, y);
    });
    ctx.lineTo(padL + gW, padT + gH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    scores.forEach((s, i) => {
      const x = padL + i * stepX;
      const y = padT + gH - (s / 100) * gH;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#6C47FF';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    scores.forEach((s, i) => {
      const x = padL + i * stepX;
      const y = padT + gH - (s / 100) * gH;
      ctx.beginPath();
      ctx.arc(x, y, i === scores.length - 1 ? 5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = i === scores.length - 1 ? '#FF6B6B' : '#6C47FF';
      ctx.fill();
    });
  }

  function init() {
    render();
    // Period tabs
    document.getElementById('analytics-period-tabs')?.addEventListener('click', e => {
      const tab = e.target.closest('.period-tab');
      if (!tab) return;
      document.querySelectorAll('.period-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      activePeriod = tab.dataset.period;
      render();
    });
    EventBus.on('view:changed', v => { if (v === 'analytics') render(); });
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'analytics') render(); });
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 16 — Skill Tree Module
───────────────────────────────────────────────────────── */
const SkillsModule = (() => {
  function render() {
    const state = StorageManager.getState();
    const canvas = document.getElementById('skill-tree-canvas');
    if (!canvas) return;
    const skills = state.skills.filter(s => !s.archived);
    if (!skills.length) {
      canvas.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⭐</div><p>No skills yet. Add your first skill!</p></div>`;
      return;
    }
    canvas.innerHTML = skills.map(s => `
      <div class="skill-card">
        <div class="skill-header">
          <div class="skill-icon">${s.icon || '⚙️'}</div>
          <div class="skill-title">${s.title}</div>
          <span class="skill-level ${s.level}">${s.level}</span>
        </div>
        <div class="skill-nodes">
          ${(s.tree_nodes || []).map(node => `
            <span class="skill-node ${(s.active_nodes || []).includes(node) ? 'active' : ''}"
              data-skill-id="${s.id}" data-node="${node}">${node}</span>`).join('')}
        </div>
        <div class="skill-prog-bar">
          <div class="skill-prog-fill" style="width:${s.progress || 0}%"></div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
          <span style="font-size:0.72rem;color:var(--text-muted)">Progress</span>
          <span style="font-size:0.78rem;font-family:var(--font-mono);color:var(--secondary)">${s.progress || 0}%</span>
        </div>
        <div class="goal-actions" style="margin-top:12px">
          <button class="btn-ghost btn-sm" data-edit-skill="${s.id}">✏️ Edit</button>
          <button class="btn-danger" data-archive-skill="${s.id}">Archive</button>
        </div>
      </div>`).join('');

    canvas.querySelectorAll('.skill-node').forEach(node => {
      node.addEventListener('click', () => {
        const { skillId, node: nodeName } = node.dataset;
        StorageManager.mutate(s => {
          const skill = s.skills.find(x => x.id === skillId);
          if (!skill) return;
          if (!skill.active_nodes) skill.active_nodes = [];
          const idx = skill.active_nodes.indexOf(nodeName);
          if (idx >= 0) { skill.active_nodes.splice(idx, 1); }
          else { skill.active_nodes.push(nodeName); }
          skill.progress = Math.round((skill.active_nodes.length / skill.tree_nodes.length) * 100);
        });
        ToastManager.show('Skill node updated!', 'success');
      });
    });

    canvas.querySelectorAll('[data-edit-skill]').forEach(btn =>
      btn.addEventListener('click', () => editSkill(btn.dataset.editSkill)));
    canvas.querySelectorAll('[data-archive-skill]').forEach(btn =>
      btn.addEventListener('click', () => {
        StorageManager.mutate(s => {
          const sk = s.skills.find(x => x.id === btn.dataset.archiveSkill);
          if (sk) sk.archived = true;
        });
        ToastManager.show('Skill archived', 'info');
      }));
  }

  function editSkill(id) {
    const state = StorageManager.getState();
    const s = state.skills.find(x => x.id === id);
    if (!s) return;
    ModalManager.openGeneric('Edit Skill', `
      <div class="form-group"><label class="form-label">Skill Title</label>
        <input class="form-input" name="title" value="${s.title}" /></div>
      <div class="form-group"><label class="form-label">Icon (emoji)</label>
        <input class="form-input" name="icon" value="${s.icon || '⚙️'}" /></div>
      <div class="form-group"><label class="form-label">Level</label>
        <select class="form-select" name="level">
          ${['beginner','intermediate','advanced'].map(l => `<option value="${l}" ${s.level===l?'selected':''}>${l}</option>`).join('')}
        </select></div>
      <div class="form-group"><label class="form-label">Skill Nodes (comma-separated)</label>
        <textarea class="form-input" name="tree_nodes" rows="3">${(s.tree_nodes || []).join(', ')}</textarea></div>`,
      data => {
        StorageManager.mutate(st => {
          const skill = st.skills.find(x => x.id === id);
          if (!skill) return;
          skill.title = data.title || skill.title;
          skill.icon = data.icon || '⚙️';
          skill.level = data.level;
          skill.tree_nodes = data.tree_nodes ? data.tree_nodes.split(',').map(t => t.trim()).filter(Boolean) : skill.tree_nodes;
        });
        ToastManager.show('Skill updated!', 'success');
      });
  }

  function addSkill() {
    ModalManager.openGeneric('New Skill', `
      <div class="form-group"><label class="form-label">Skill Title</label>
        <input class="form-input" name="title" placeholder="e.g. Machine Learning" /></div>
      <div class="form-group"><label class="form-label">Icon (emoji)</label>
        <input class="form-input" name="icon" value="⚙️" /></div>
      <div class="form-group"><label class="form-label">Level</label>
        <select class="form-select" name="level">
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
        </select></div>
      <div class="form-group"><label class="form-label">Skill Nodes (comma-separated)</label>
        <textarea class="form-input" name="tree_nodes" rows="3" placeholder="e.g. Linear Regression, Neural Networks, CNN"></textarea></div>`,
      data => {
        if (!data.title?.trim()) { ToastManager.show('Title required', 'error'); return; }
        const nodes = data.tree_nodes ? data.tree_nodes.split(',').map(t => t.trim()).filter(Boolean) : [];
        StorageManager.mutate(s => {
          s.skills.push({
            id: StorageManager.genId('s'), title: data.title.trim(),
            level: data.level, icon: data.icon || '⚙️',
            tree_nodes: nodes, active_nodes: [], progress: 0, archived: false
          });
        });
        ToastManager.show('Skill created!', 'success');
      });
  }

  function init() {
    render();
    document.getElementById('add-skill-btn')?.addEventListener('click', addSkill);
    EventBus.on('state:changed', () => { if (Router.getCurrent() === 'skills') render(); });
    EventBus.on('view:changed', v => { if (v === 'skills') render(); });
  }

  return { init, render };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 17 — Focus Mode
───────────────────────────────────────────────────────── */
const FocusMode = (() => {
  let timer = null;
  let totalSeconds = 55 * 60;
  let remainingSeconds = totalSeconds;
  let isPaused = false;
  let currentTask = null;
  let pomoCount = 1;

  function start(task) {
    currentTask = task;
    remainingSeconds = totalSeconds;
    isPaused = false;
    pomoCount = 1;

    const el = document.getElementById('focus-mode');
    const titleEl = document.getElementById('focus-task-title');
    const countEl = document.getElementById('pomo-count');
    if (!el) return;

    if (titleEl) titleEl.textContent = task?.title || 'Focus Session';
    if (countEl) countEl.textContent = pomoCount;

    el.classList.remove('hidden');
    document.body.classList.add('focus-active');
    updateDisplay();
    startTimer();
  }

  function startTimer() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (isPaused) return;
      remainingSeconds--;
      if (remainingSeconds <= 0) {
        clearInterval(timer);
        onPomoDone();
        return;
      }
      updateDisplay();
    }, 1000);
  }

  function onPomoDone() {
    ToastManager.show(`🍅 Pomodoro ${pomoCount} done! Take a break.`, 'success', 5000);
    // Update pomodoro stats
    StorageManager.mutate(s => {
      if (!s.pomodoro_stats) s.pomodoro_stats = { total: 0, today: 0, week: 0, completion_rate: 0 };
      s.pomodoro_stats.total++;
      s.pomodoro_stats.today++;
      s.pomodoro_stats.week++;
      // Recalculate completion rate: completed / started (approximate via total vs today's tasks)
      const totalTasks = s.tasks.filter(t => !t.archived).length || 1;
      const doneTasks = s.tasks.filter(t => t.status === 'done' && !t.archived).length;
      s.pomodoro_stats.completion_rate = Math.round((doneTasks / totalTasks) * 100);
      // Update task actual time
      if (currentTask) {
        const task = s.tasks.find(t => t.id === currentTask.id);
        // Dynamically adds the exact session length in minutes instead of 25
        if (task) task.act_time = (task.act_time || 0) + Math.round(totalSeconds / 60);
      }
    });
    if (pomoCount < 4) {
      pomoCount++;
      document.getElementById('pomo-count').textContent = pomoCount;
      remainingSeconds = pomoCount % 4 === 0 ? 15 * 60 : 5 * 60; // Long break at 4
      updateDisplay();
      setTimeout(() => {
        remainingSeconds = totalSeconds;
        startTimer();
      }, (pomoCount % 4 === 0 ? 15 : 5) * 60 * 1000);
    } else {
      ToastManager.show('🎉 Full Pomodoro set complete! Outstanding work!', 'success', 5000);
      end();
    }
  }

  function updateDisplay() {
    const timerEl = document.getElementById('focus-timer');
    const progressEl = document.getElementById('focus-progress-bar');
    if (timerEl) {
      const m = Math.floor(remainingSeconds / 60).toString().padStart(2, '0');
      const s = (remainingSeconds % 60).toString().padStart(2, '0');
      timerEl.textContent = `${m}:${s}`;
    }
    if (progressEl) {
      const pct = ((totalSeconds - remainingSeconds) / totalSeconds) * 100;
      progressEl.style.width = pct + '%';
    }
  }

  function pauseResume() {
    isPaused = !isPaused;
    const btn = document.getElementById('focus-pause-btn');
    if (btn) btn.textContent = isPaused ? 'Resume' : 'Pause';
  }

  function end() {
    clearInterval(timer);
    const el = document.getElementById('focus-mode');
    
    // --- NEW FIX: Save Focus Notes ---
    const notesEl = document.getElementById('focus-notes');
    if (notesEl && notesEl.value.trim() !== '') {
      StorageManager.mutate(s => {
        if (!s.notes) s.notes = [];
        s.notes.push({
          id: StorageManager.genId('n'),
          title: `Focus Note: ${currentTask ? currentTask.title : 'Session'}`,
          body: notesEl.value.trim(),
          linked_project_id: currentTask ? currentTask.linked_proj_id : '',
          created_at: StorageManager.todayStr(),
          updated_at: StorageManager.todayStr(),
          archived: false
        });
      });
      notesEl.value = ''; // Clear for the next session
      ToastManager.show('Focus notes saved to Knowledge Vault', 'success');
    }
    // ---------------------------------

    if (el) el.classList.add('hidden');
    document.body.classList.remove('focus-active');
    ToastManager.show('Focus session ended. Great work!', 'info');
  }

  function init() {
    document.getElementById('start-focus-btn')?.addEventListener('click', () => {
      const state = StorageManager.getState();
      const today = StorageManager.todayStr();
      const highlightId = state.journal[today]?.daily_highlight;
      const task = state.tasks.find(t => t.id === highlightId) || state.tasks.find(t => t.status !== 'done' && !t.archived);
      start(task);
    });
    document.getElementById('focus-pause-btn')?.addEventListener('click', pauseResume);
    document.getElementById('focus-end-btn')?.addEventListener('click', end);
    document.getElementById('focus-escape-btn')?.addEventListener('click', end);
  }

  return { init, start };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 18 — Quick Add Modal
───────────────────────────────────────────────────────── */
const QuickAddModule = (() => {
  let activeTab = 'task';

  function getTaskForm() {
    const state = StorageManager.getState();
    const projects = state.projects.filter(p => !p.archived);
    const categories = state.task_categories || [];
    return `
      <div class="form-group"><label class="form-label">Task Title</label>
        <input class="form-input" id="qa-title" placeholder="What needs to be done?" autofocus /></div>
      <div class="form-group"><label class="form-label">Project</label>
        <select class="form-select" id="qa-project">
          <option value="">— No Project —</option>
          ${projects.map(p => `<option value="${p.id}">${p.title}</option>`).join('')}
        </select></div>
      <div class="form-row" style="gap:10px">
        <div class="form-group" style="flex:1"><label class="form-label">Productivity</label>
          <select class="form-select" id="qa-productivity">
            <option value="unset">◌ Not Tagged</option>
            <option value="productive">✅ Productive</option>
            <option value="unproductive">❌ Unproductive</option>
          </select></div>
        <div class="form-group" style="flex:1"><label class="form-label">Category</label>
          <input class="form-input" id="qa-category" list="qa-category-list" placeholder="e.g. Work…" />
          <datalist id="qa-category-list">${categories.map(c => `<option value="${c}">`).join('')}</datalist>
        </div>
      </div>
      <div class="form-group"><label class="form-label">Tags</label>
        <input class="form-input" id="qa-tags" placeholder="@Laptop, @Deep-Work" /></div>
      <button class="btn-primary" style="width:100%;margin-top:8px" id="qa-submit">Add Task</button>`;
  }

  function getGoalForm() {
    return `
      <div class="form-group"><label class="form-label">Goal Title</label>
        <input class="form-input" id="qa-title" placeholder="What do you want to achieve?" autofocus /></div>
      <div class="form-group"><label class="form-label">Life Area</label>
        <select class="form-select" id="qa-area">
          ${['learning','health','career','finance','social','mindset'].map(a => `<option value="${a}">${a}</option>`).join('')}
        </select></div>
      <button class="btn-primary" style="width:100%;margin-top:8px" id="qa-submit">Add Goal</button>`;
  }

  function getHabitForm() {
    return `
      <div class="form-group"><label class="form-label">Habit</label>
        <input class="form-input" id="qa-title" placeholder="e.g. Morning Run" autofocus /></div>
      <div class="form-group"><label class="form-label">Trigger</label>
        <input class="form-input" id="qa-trigger" placeholder="e.g. After Waking Up" /></div>
      <button class="btn-primary" style="width:100%;margin-top:8px" id="qa-submit">Add Habit</button>`;
  }

  function getNoteForm() {
    return `
      <div class="form-group"><label class="form-label">Note Title</label>
        <input class="form-input" id="qa-title" placeholder="Quick note…" autofocus /></div>
      <div class="form-group"><label class="form-label">Content</label>
        <textarea class="form-input" id="qa-body" rows="4" placeholder="Write your note…"></textarea></div>
      <button class="btn-primary" style="width:100%;margin-top:8px" id="qa-submit">Add Note</button>`;
  }

  function renderTab() {
    const body = document.getElementById('quick-add-body');
    if (!body) return;
    const forms = { task: getTaskForm, goal: getGoalForm, habit: getHabitForm, note: getNoteForm };
    body.innerHTML = `<div style="padding:20px">${forms[activeTab]?.() || ''}</div>`;

    document.getElementById('qa-submit')?.addEventListener('click', submitQA);
  }

  function submitQA() {
    const title = document.getElementById('qa-title')?.value?.trim();
    if (!title) { ToastManager.show('Title is required', 'error'); return; }
    const today = StorageManager.todayStr();

    if (activeTab === 'task') {
      const projId = document.getElementById('qa-project')?.value;
      const tags = document.getElementById('qa-tags')?.value?.split(',').map(t => t.trim()).filter(Boolean) || [];
      const productivity = document.getElementById('qa-productivity')?.value || 'unset';
      const category = document.getElementById('qa-category')?.value?.trim() || '';
      StorageManager.mutate(s => {
        if (category && !s.task_categories.includes(category)) s.task_categories.push(category);
        s.tasks.push({
          id: StorageManager.genId('t'), title, linked_proj_id: projId, tags,
          created_at: today, started_at: today, delay_days: 0,
          est_time: 60, act_time: 0, status: 'todo', archived: false, subtasks: [],
          productivity, category, completed_at: ''
        });
      });
      ToastManager.show('Task added!', 'success');
    } else if (activeTab === 'goal') {
      const area = document.getElementById('qa-area')?.value;
      StorageManager.mutate(s => {
        s.goals.push({ id: StorageManager.genId('g'), title, area, progress: 0, archived: false });
      });
      ToastManager.show('Goal added!', 'success');
    } else if (activeTab === 'habit') {
      const trigger = document.getElementById('qa-trigger')?.value || 'Daily';
      StorageManager.mutate(s => {
        s.habits.push({ id: StorageManager.genId('h'), title, trigger_habit: trigger, history: {}, archived: false, streak: 0 });
      });
      ToastManager.show('Habit added!', 'success');
    } else if (activeTab === 'note') {
      const body = document.getElementById('qa-body')?.value || '';
      StorageManager.mutate(s => {
        if (!s.notes) s.notes = [];
        s.notes.push({ id: StorageManager.genId('n'), title, body, created_at: today, updated_at: today, archived: false });
      });
      ToastManager.show('Note added!', 'success');
    }

    closeModal();
  }

  function openModal() {
    document.getElementById('quick-add-overlay').classList.remove('hidden');
    activeTab = 'task';
    document.querySelectorAll('.qa-tab').forEach(t => t.classList.toggle('active', t.dataset.qaTab === 'task'));
    renderTab();
  }

  function closeModal() {
    document.getElementById('quick-add-overlay').classList.add('hidden');
  }

  function init() {
    document.getElementById('quick-add-btn')?.addEventListener('click', openModal);
    document.getElementById('quick-add-close')?.addEventListener('click', closeModal);
    document.getElementById('quick-add-overlay')?.addEventListener('click', e => {
      if (e.target === document.getElementById('quick-add-overlay')) closeModal();
    });
    document.querySelectorAll('.qa-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.qa-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        activeTab = tab.dataset.qaTab;
        renderTab();
      });
    });
  }

  return { init, openModal };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 19 — Generic Modal Manager
───────────────────────────────────────────────────────── */
const ModalManager = (() => {
  let onSave = null;

  function openGeneric(title, bodyHTML, saveCallback) {
    const overlay = document.getElementById('generic-modal-overlay');
    const titleEl = document.getElementById('generic-modal-title');
    const bodyEl = document.getElementById('generic-modal-body');
    if (!overlay) return;
    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerHTML = bodyHTML;
    onSave = saveCallback;
    overlay.classList.remove('hidden');
    // Focus first input
    setTimeout(() => bodyEl?.querySelector('input, textarea, select')?.focus(), 50);
  }

  function closeGeneric() {
    document.getElementById('generic-modal-overlay')?.classList.add('hidden');
    onSave = null;
  }

  function collectFormData() {
    const body = document.getElementById('generic-modal-body');
    if (!body) return {};
    const data = {};
    body.querySelectorAll('[name]').forEach(el => {
      data[el.name] = el.value;
    });
    return data;
  }

  function init() {
    document.getElementById('generic-modal-save')?.addEventListener('click', () => {
      const data = collectFormData();
      if (onSave) onSave(data);
      closeGeneric();
    });
    document.getElementById('generic-modal-cancel')?.addEventListener('click', closeGeneric);
    document.getElementById('generic-modal-close')?.addEventListener('click', closeGeneric);
    document.getElementById('generic-modal-overlay')?.addEventListener('click', e => {
      if (e.target === document.getElementById('generic-modal-overlay')) closeGeneric();
    });
  }

  return { init, openGeneric, closeGeneric };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 20 — Omni Search
───────────────────────────────────────────────────────── */
const OmniSearch = (() => {
  function open() {
    document.getElementById('omni-overlay')?.classList.remove('hidden');
    document.getElementById('omni-input')?.focus();
  }

  function close() {
    document.getElementById('omni-overlay')?.classList.add('hidden');
    const input = document.getElementById('omni-input');
    if (input) input.value = '';
    document.getElementById('omni-results').innerHTML = '';
  }

  function search(query) {
    const state = StorageManager.getState();
    const q = query.toLowerCase().trim();
    if (!q) { document.getElementById('omni-results').innerHTML = ''; return; }

    const results = [];
    state.tasks.filter(t => !t.archived && t.title.toLowerCase().includes(q))
      .forEach(t => results.push({ type: 'task', label: t.title, id: t.id, view: 'tasks' }));
    state.goals.filter(g => !g.archived && g.title.toLowerCase().includes(q))
      .forEach(g => results.push({ type: 'goal', label: g.title, id: g.id, view: 'goals' }));
    (state.notes || []).filter(n => !n.archived && (n.title.toLowerCase().includes(q) || n.body?.toLowerCase().includes(q)))
      .forEach(n => results.push({ type: 'note', label: n.title, id: n.id, view: 'knowledge' }));
    state.projects.filter(p => !p.archived && p.title.toLowerCase().includes(q))
      .forEach(p => results.push({ type: 'project', label: p.title, id: p.id, view: 'projects' }));

    const el = document.getElementById('omni-results');
    if (!results.length) {
      el.innerHTML = '<div class="omni-empty">No results found.</div>';
      return;
    }
    el.innerHTML = results.slice(0, 12).map(r => `
      <div class="omni-result-item" data-view="${r.view}">
        <span class="omni-result-type ${r.type}">${r.type}</span>
        <span class="omni-result-title">${r.label}</span>
      </div>`).join('');

    el.querySelectorAll('.omni-result-item').forEach(item => {
      item.addEventListener('click', () => {
        Router.navigate(item.dataset.view);
        close();
      });
    });
  }

  function init() {
    document.getElementById('omni-search-trigger')?.addEventListener('click', open);
    document.getElementById('omni-input')?.addEventListener('input', e => search(e.target.value));
    document.getElementById('omni-overlay')?.addEventListener('click', e => {
      if (e.target === document.getElementById('omni-overlay')) close();
    });

    // Keyboard shortcut Ctrl+K / Cmd+K
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        const overlay = document.getElementById('omni-overlay');
        overlay?.classList.contains('hidden') ? open() : close();
      }
      if (e.key === 'Escape') close();
      // Quick add: Q key when no input focused
      if (e.key === 'q' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        QuickAddModule.openModal();
      }
      // Undo/Redo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) { e.preventDefault(); StorageManager.undo(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) { e.preventDefault(); StorageManager.redo(); }
    });
  }

  return { init };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 21 — End-of-Day Rescheduler
───────────────────────────────────────────────────────── */
const Rescheduler = (() => {
  function checkEndOfDay() {
    const now = new Date();
    if (now.getHours() >= 21) {
      const state = StorageManager.getState();
      const today = StorageManager.todayStr();
      const missed = state.tasks.filter(t => t.status !== 'done' && t.started_at === today && !t.archived);
      if (missed.length && !sessionStorage.getItem('reschedule_shown')) {
        showModal(missed);
        sessionStorage.setItem('reschedule_shown', '1');
      }
    }
  }

  function showModal(missed) {
    const overlay = document.getElementById('reschedule-overlay');
    const list = document.getElementById('reschedule-list');
    if (!overlay || !list) return;
    list.innerHTML = missed.map(t => `
      <div class="reschedule-item">
        <input type="checkbox" checked value="${t.id}" id="rs-${t.id}" />
        <label for="rs-${t.id}" style="flex:1">${t.title}</label>
        <span style="font-size:0.72rem;color:var(--text-muted)">${t.est_time}min</span>
      </div>`).join('');
    overlay.classList.remove('hidden');

    document.getElementById('reschedule-confirm')?.addEventListener('click', () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().split('T')[0];
      const checked = [...list.querySelectorAll('input[type=checkbox]:checked')].map(i => i.value);
      StorageManager.mutate(s => {
        checked.forEach(id => {
          const t = s.tasks.find(x => x.id === id);
          if (t) { t.started_at = tomorrowStr; t.delay_days = (t.delay_days || 0) + 1; }
        });
      });
      overlay.classList.add('hidden');
      ToastManager.show(`${checked.length} tasks rolled to tomorrow`, 'info');
    });

    document.getElementById('reschedule-dismiss')?.addEventListener('click', () => {
      overlay.classList.add('hidden');
    });
  }

  function init() {
    checkEndOfDay();
    setInterval(checkEndOfDay, 60 * 60 * 1000);
  }

  return { init };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 22 — Notifications
───────────────────────────────────────────────────────── */
const NotificationModule = (() => {
  function generateNotifications() {
    const state = StorageManager.getState();
    const today = StorageManager.todayStr();
    const notifs = [];
    const undoneTasks = state.tasks.filter(t => t.started_at === today && t.status !== 'done' && !t.archived);
    if (undoneTasks.length) notifs.push({ text: `${undoneTasks.length} tasks pending today`, type: 'warning' });
    const unhitHabits = state.habits.filter(h => !h.archived && !h.history[today]);
    if (unhitHabits.length) notifs.push({ text: `${unhitHabits.length} habits not done yet`, type: 'info' });
    const lowGoals = state.goals.filter(g => !g.archived && g.progress < 20);
    if (lowGoals.length) notifs.push({ text: `${lowGoals.length} goals need attention`, type: 'error' });

    const badge = document.getElementById('notif-badge');
    if (badge) {
      badge.textContent = notifs.length;
      badge.style.display = notifs.length ? 'flex' : 'none';
    }
    return notifs;
  }

  function init() {
    generateNotifications();
    document.getElementById('notifications-btn')?.addEventListener('click', () => {
      const notifs = generateNotifications();
      if (!notifs.length) { ToastManager.show('No new notifications', 'info'); return; }
      notifs.forEach((n, i) => setTimeout(() => ToastManager.show(n.text, n.type), i * 600));
    });
    EventBus.on('state:changed', generateNotifications);
  }

  return { init };
})();

/* ─────────────────────────────────────────────────────────
   MODULE 23 — Analytics Engine (Focus Score)
───────────────────────────────────────────────────────── */
const AnalyticsEngine = (() => {
  function recalculateFocusScore() {
    const state = StorageManager.getState();
    const today = StorageManager.todayStr();
    const ps = state.pomodoro_stats || {};
    const deepWorkHours = state.journal[today]?.time_audit?.study || 0;
    const pomoToday = ps.today || 0;
    const completionRate = ps.completion_rate || 0;
    const habitsDone = state.habits.filter(h => h.history[today]).length;
    const totalHabits = state.habits.filter(h => !h.archived).length || 1;
    const habitRatio = habitsDone / totalHabits;

    // Weighted score: deep work 35%, pomodoros 25%, completion rate 25%, habits 15%
    const score = Math.round(
      (Math.min(deepWorkHours / 6, 1) * 35) +
      (Math.min(pomoToday / 8, 1) * 25) +
      (completionRate / 100 * 25) +
      (habitRatio * 15)
    );

    StorageManager.mutate(s => {
      s.user.focus_score = Math.max(1, Math.min(100, score || s.user.focus_score));
    },true);
  }

  function updateStreak() {
    const state = StorageManager.getState();
    const today = new Date();
    let streak = 0;
    for (let i = 0; i < 365; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split('T')[0];
      const hadActivity = state.habits.some(h => h.history[key]) || !!state.journal[key];
      if (hadActivity) { streak++; } else { break; }
    }
    if (streak !== state.user.current_streak) {
      StorageManager.mutate(s => { s.user.current_streak = streak; },true);
    }
  }

  function checkAchievements() {
    const state = StorageManager.getState();
    const unlocked = [];
    const existing = (state.achievements || []).map(a => a.title);

    if (state.pomodoro_stats?.total >= 100 && !existing.includes('100 Pomodoros Completed')) {
      unlocked.push({ id: StorageManager.genId('a'), icon: '🏆', title: '100 Pomodoros Completed', date: StorageManager.todayStr() });
    }
    if (state.user.current_streak >= 10 && !existing.includes('10-Day Streak')) {
      unlocked.push({ id: StorageManager.genId('a'), icon: '🔥', title: '10-Day Streak', date: StorageManager.todayStr() });
    }
    if (state.goals.some(g => g.progress >= 100) && !existing.includes('First Goal Completed')) {
      unlocked.push({ id: StorageManager.genId('a'), icon: '🎯', title: 'First Goal Completed', date: StorageManager.todayStr() });
    }

    if (unlocked.length) {
      StorageManager.mutate(s => { s.achievements.push(...unlocked); });
      unlocked.forEach(a => ToastManager.show(`🏆 Achievement unlocked: ${a.title}`, 'success', 5000));
    }
  }

  function init() {
    recalculateFocusScore();
    updateStreak();
    checkAchievements();
    GreetingModule.updateDock();

    // Recalculate periodically
    setInterval(() => {
      recalculateFocusScore();
      updateStreak();
      checkAchievements();
      GreetingModule.updateDock();
    }, 5 * 60 * 1000);

    EventBus.on('habits:updated', () => {
      recalculateFocusScore();
      GreetingModule.updateDock();
    });
  }

  return { init, recalculateFocusScore };
})();

/* ─────────────────────────────────────────────────────────
   BOOT — Initialize all modules
───────────────────────────────────────────────────────── */
(function boot() {
  // 1. Load state from localStorage
  StorageManager.load();

  // 2. Wait for DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init() {
    // Core infrastructure
    ThemeManager.init();
    GreetingModule.init();
    Router.init();
    ModalManager.init();
    OmniSearch.init();
    QuickAddModule.init();
    NotificationModule.init();

    // Feature modules
    TodayModule.init();
    DashboardModule.init();
    GoalsModule.init();
    ProjectsModule.init();
    TasksModule.init();
    HabitsModule.init();
    CalendarModule.init();
    KnowledgeModule.init();
    AnalyticsModule.init();
    SkillsModule.init();
    FocusMode.init();
    Rescheduler.init();
    AnalyticsEngine.init();

    // Re-render greeting & dock on state changes
    EventBus.on('state:changed', () => {
      GreetingModule.updateDock();
    });

    const welcomeName = StorageManager.getState().user?.name || 'there';
    console.log('%cPGOS v5.0 — Personal Growth Operating System booted ✓', 'color:#06b6d4;font-weight:700;font-size:14px;');
    ToastManager.show(`PGOS loaded. Welcome back, ${welcomeName}!`, 'success', 3000);
  }
})();