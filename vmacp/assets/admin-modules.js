// VaIMod 管理后台扩展模块前端（v67）
// 挂载到 admin.js 暴露的 window.__vaimodAc 桥接对象上：动态注册侧边栏入口与页面，全部数据走后端 /PM/api/admin/modules/*。
// 主站 public/PM/assets/admin-modules.js 与 vmacp/assets/admin-modules.js 保持同一份源码。
import { api, el, clear, fmtTime, toast } from './common.js';

const $ = (id) => document.getElementById(id);
const br = () => window.__vaimodAc || {};
const can = (p) => !!(p && br().hasPerm && br().hasPerm(p));
const canAny = (list) => !!(list && br().hasAnyPerm && br().hasAnyPerm(list));

const fmtDate = (ts) => (ts ? fmtTime(ts) : '—');
const fmtNum = (n) => Number(n || 0).toLocaleString('zh-CN');

const ICONS = {
  community: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v10H9l-4 3.5V15H4z"/><path d="M8 9h8M8 12h5"/></svg>',
  content: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/></svg>',
  game: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8L6.7 19.5l1-6L3.4 9.3l6-.9z"/></svg>',
  notify: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  support: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/><path d="m6 6 3.5 3.5M18 6l-3.5 3.5M6 18l3.5-3.5M18 18l-3.5-3.5"/></svg>',
  analytics: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6M20 16V6"/></svg>',
  integration: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7H6a3 3 0 0 0 0 6h3M15 7h3a3 3 0 0 1 0 6h-3"/><path d="M8 10h8v4H8z"/><path d="M12 5v2M12 17v2"/></svg>',
  developer: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12"/></svg>',
  system: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>',
  icStat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg>',
  icBox: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 7v10l8 4 8-4V7z"/><path d="m4 7 8 4 8-4M12 11v10"/></svg>',
  icUser: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>',
  icAlert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 20h20z"/><path d="M12 9v5M12 17h.01"/></svg>',
  icCheck: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  icClock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  icNotify: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  icSupport: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/><path d="m6 6 3.5 3.5M18 6l-3.5 3.5M6 18l3.5-3.5M18 18l-3.5-3.5"/></svg>',
  icSystem: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>',
  icKey: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="3.5"/><path d="m10.5 12.5 8-8M15 8l2.5 2.5M18 5l2 2"/></svg>',
};

// ---------------- 通用小组件 ----------------

function badge(text, kind = '') {
  return el('span', { class: 'pm-badge' + (kind ? ' ac-mb-' + kind : '') }, text);
}

const STATUS_KINDS = {
  published: ['已发布', 'ok'],
  active: ['启用', 'ok'],
  on: ['上架', 'ok'],
  open: ['待处理', 'info'],
  pending: ['待处理', 'warn'],
  assigned: ['已指派', 'info'],
  draft: ['草稿', 'muted'],
  paused: ['已暂停', 'muted'],
  off: ['已下架', 'muted'],
  disabled: ['已停用', 'muted'],
  archived: ['已归档', 'muted'],
  hidden: ['已隐藏', 'warn'],
  deleted: ['已删除', 'err'],
  revoked: ['已吊销', 'err'],
  resolved: ['已解决', 'ok'],
  approved: ['已通过', 'ok'],
  rejected: ['已驳回', 'err'],
  dismissed: ['已驳回', 'muted'],
  closed: ['已关闭', 'muted'],
  canceled: ['已取消', 'muted'],
  ended: ['已结束', 'muted'],
  sent: ['已发送', 'ok'],
  info: ['提示', 'info'],
  warn: ['警告', 'warn'],
  critical: ['严重', 'err'],
};

function statusBadge(status, map = STATUS_KINDS) {
  const def = map[status] || [status || '未知', 'muted'];
  return badge(def[0], def[1]);
}

function statCard(label, value, tone = 'blue', icon = ICONS.icStat) {
  const ic = el('div', { class: `ac-stat-ic ac-tone-${tone}`, html: icon });
  return el('div', { class: 'ac-stat' }, ic, el('div', { class: 'ac-stat-text' }, el('div', { class: 'ac-stat-n', text: String(value) }), el('div', { class: 'ac-stat-l', text: label })));
}

function pageHead(title, desc, actions) {
  const head = el('div', { class: 'ac-page-head' });
  head.appendChild(el('div', {}, el('h2', { class: 'ac-section-title', text: title }), el('p', { text: desc })));
  if (actions && actions.length) head.appendChild(el('div', { class: 'ac-mod-top-actions' }, ...actions));
  return head;
}

function card(title, hint, ...children) {
  const head = el('div', { class: 'ac-card-head' }, el('h3', { text: title }));
  if (hint) head.appendChild(el('span', { class: 'ac-hint', text: hint }));
  return el('div', { class: 'ac-card' }, head, ...children);
}

function hint(text) {
  return el('p', { class: 'pm-hint', text });
}

function errBox() {
  return el('p', { class: 'pm-error', role: 'alert', hidden: true });
}

function showErr(node, message) {
  node.textContent = message || '';
  node.hidden = !message;
}

function rowBtn(label, onClick, variant = '') {
  return el('button', { type: 'button', class: 'pm-btn pm-btn-sm' + (variant ? ' ' + variant : ''), onclick: onClick }, label);
}

function permBtn(label, perm, fn, variant = '') {
  if (perm && !canAny(Array.isArray(perm) ? perm : [perm])) return null;
  return rowBtn(label, async () => {
    try {
      await fn();
    } catch (e) {
      toast((e && e.message) || '操作失败', 'err');
    }
  }, variant);
}

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function toLocalInput(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------------- 弹窗与表单 ----------------

function ensureDialog() {
  let dlg = $('modDialog');
  if (dlg) return dlg;
  dlg = el('dialog', { id: 'modDialog', class: 'pm-dialog pm-dialog-wide' });
  const cardEl = el('div', { class: 'pm-dialog-card' });
  cardEl.append(
    el('button', { type: 'button', class: 'pm-close', 'aria-label': '关闭', onclick: () => dlg.close() }, '×'),
    el('h2', { class: 'pm-dialog-title', id: 'modDialogTitle' }),
    el('div', { class: 'ac-mod-dialog-body', id: 'modDialogBody' }),
  );
  dlg.appendChild(cardEl);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.appendChild(dlg);
  return dlg;
}

function openModal(title, content) {
  const dlg = ensureDialog();
  $('modDialogTitle').textContent = title;
  const body = $('modDialogBody');
  clear(body);
  if (typeof content === 'string') body.appendChild(el('p', { class: 'pm-hint', text: content }));
  else if (content) body.appendChild(content);
  if (!dlg.open) dlg.showModal();
  return dlg;
}

function closeModal() {
  const dlg = $('modDialog');
  if (dlg && dlg.open) dlg.close();
}

function buildForm(fields, initial = {}) {
  const form = el('form', { class: 'pm-form ac-edit-grid ac-mod-form' });
  const inputs = {};
  for (const f of fields) {
    const wide = f.span2 || f.type === 'textarea' || f.type === 'json';
    if (f.type === 'checkbox') {
      const wrap = el('label', { class: 'pm-field ac-mod-checkfield' + (wide ? ' span2' : '') });
      const input = el('input', { type: 'checkbox', name: f.name });
      input.checked = f.value !== undefined && f.value !== null ? !!f.value : !!(initial[f.name]);
      wrap.append(input, el('span', { text: f.label }), f.hint ? el('small', { class: 'ac-hint', text: f.hint }) : null);
      form.appendChild(wrap);
      inputs[f.name] = input;
      continue;
    }
    const wrap = el('div', { class: 'pm-field' + (wide ? ' span2' : '') });
    wrap.appendChild(el('span', { text: f.label + (f.required ? ' *' : '') }));
    const val = initial[f.name] !== undefined && initial[f.name] !== null ? initial[f.name] : f.value;
    let input;
    if (f.type === 'textarea' || f.type === 'json') {
      input = el('textarea', { name: f.name, rows: f.rows || (f.type === 'json' ? 6 : 3), maxlength: f.maxlength || 4000, placeholder: f.placeholder || '' });
      input.value = val === undefined || val === null ? '' : f.type === 'json' ? (typeof val === 'string' ? val : JSON.stringify(val, null, 2)) : String(val);
    } else if (f.type === 'select') {
      input = el('select', { name: f.name });
      for (const o of f.options) {
        const opt = el('option', { value: o.value }, o.label);
        if (String(val) === String(o.value)) opt.selected = true;
        input.appendChild(opt);
      }
    } else if (f.type === 'datetime') {
      input = el('input', { type: 'datetime-local', name: f.name });
      input.value = toLocalInput(val);
    } else {
      input = el('input', { name: f.name, type: f.type === 'number' ? 'number' : 'text', maxlength: f.maxlength || 200, placeholder: f.placeholder || '' });
      input.value = val === undefined || val === null ? '' : String(val);
      if (f.type === 'number') {
        if (f.min !== undefined) input.min = String(f.min);
        if (f.max !== undefined) input.max = String(f.max);
      }
    }
    wrap.appendChild(input);
    if (f.hint) wrap.appendChild(el('small', { class: 'ac-hint', text: f.hint }));
    form.appendChild(wrap);
    inputs[f.name] = input;
  }
  const msg = el('p', { class: 'pm-error ac-mod-form-msg', role: 'alert', hidden: true });
  const btns = el('div', { class: 'ac-mod-form-btns span2' });
  const submitBtn = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '保存');
  const cancelBtn = el('button', { type: 'button', class: 'pm-btn pm-btn-ghost pm-btn-sm', onclick: () => closeModal() }, '取消');
  btns.append(submitBtn, cancelBtn);
  form.append(msg, btns);
  form.__msg = msg;
  form.__submitBtn = submitBtn;
  form.__values = () => {
    const out = {};
    for (const f of fields) {
      const inp = inputs[f.name];
      if (f.type === 'checkbox') out[f.name] = inp.checked;
      else if (f.type === 'number') out[f.name] = inp.value === '' ? 0 : Number(inp.value);
      else if (f.type === 'datetime') out[f.name] = inp.value ? Math.floor(new Date(inp.value).getTime() / 1000) : 0;
      else if (f.type === 'json') {
        const raw = inp.value.trim();
        if (!raw) out[f.name] = f.value ?? {};
        else {
          try {
            out[f.name] = JSON.parse(raw);
          } catch {
            throw new Error(`「${f.label}」不是合法的 JSON`);
          }
        }
      } else out[f.name] = inp.value;
    }
    return out;
  };
  return form;
}

function openFormModal({ title, fields, initial = {}, submitText = '保存', onSubmit, intro }) {
  const wrap = el('div', { class: 'ac-mod-form-wrap' });
  if (intro) wrap.appendChild(el('p', { class: 'pm-hint', text: intro }));
  const form = buildForm(fields, initial);
  wrap.appendChild(form);
  form.__submitBtn.textContent = submitText;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr(form.__msg, '');
    let values;
    try {
      values = form.__values();
    } catch (err) {
      showErr(form.__msg, err.message || String(err));
      return;
    }
    for (const f of fields) {
      if (f.required && (values[f.name] === '' || values[f.name] === null || values[f.name] === undefined)) {
        showErr(form.__msg, `请填写：${f.label}`);
        return;
      }
    }
    form.__submitBtn.disabled = true;
    try {
      await onSubmit(values, form);
      closeModal();
    } catch (err) {
      showErr(form.__msg, (err && err.message) || String(err));
    } finally {
      form.__submitBtn.disabled = false;
    }
  });
  openModal(title, wrap);
  return form;
}

function secretModal(title, label, value) {
  const wrap = el('div', { class: 'ac-mod-secret' });
  wrap.appendChild(el('p', { class: 'pm-hint', text: '请立即复制并妥善保存，关闭后仅拥有对应权限的管理员可再次查看。' }));
  const row = el('div', { class: 'ac-mod-secret-row' });
  const input = el('input', { type: 'text', readonly: true, class: 'ac-mod-mono', value: String(value || '') });
  const copyBtn = el('button', {
    type: 'button',
    class: 'pm-btn pm-btn-primary pm-btn-sm',
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(String(value || ''));
        toast('已复制到剪贴板');
      } catch {
        input.select();
        toast('已选中，请手动复制');
      }
    },
  }, '复制');
  row.append(input, copyBtn);
  wrap.append(el('p', { class: 'ac-mod-secret-label', text: label }), row);
  openModal(title, wrap);
}

// ---------------- 列表 / 分页 / 通用 CRUD ----------------

function dataTable(columns, rows, opts = {}) {
  const table = el('table', { class: 'ac-mod-table' });
  const thead = el('thead');
  const headRow = el('tr');
  for (const c of columns) headRow.appendChild(el('th', { class: c.cls || '' }, c.label));
  if (opts.actions) headRow.appendChild(el('th', { class: 'ac-mod-th-actions' }, '操作'));
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  if (!rows.length) {
    tbody.appendChild(el('tr', {}, el('td', { colspan: String(columns.length + (opts.actions ? 1 : 0)), class: 'ac-mod-empty' }, opts.empty || '暂无数据')));
  } else {
    for (const row of rows) {
      const tr = el('tr');
      for (const c of columns) {
        const td = el('td', { class: c.cls || '' });
        const v = c.render ? c.render(row) : row[c.key];
        if (v && typeof v === 'object' && v.nodeType) td.appendChild(v);
        else td.textContent = v === undefined || v === null || v === '' ? '—' : String(v);
        tr.appendChild(td);
      }
      if (opts.actions) {
        const td = el('td', { class: 'ac-mod-actions-cell' });
        const btns = (opts.actions(row) || []).filter(Boolean);
        if (btns.length) for (const b of btns) td.appendChild(b);
        else td.appendChild(el('span', { class: 'ac-mod-muted', text: '—' }));
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }
  table.appendChild(tbody);
  return table;
}

function renderPager(box, total, st, onGo) {
  clear(box);
  const pages = Math.max(1, Math.ceil(total / 20));
  if (total <= 0) return;
  box.append(
    el('span', { text: `共 ${total} 条 · 第 ${st.page} / ${pages} 页` }),
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', disabled: st.page <= 1, onclick: () => onGo(st.page - 1) }, '上一页'),
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', disabled: st.page >= pages, onclick: () => onGo(st.page + 1) }, '下一页'),
  );
}

function mountList(host, cfg) {
  clear(host);
  const st = { page: 1, q: '', f: {} };
  const toolbar = el('div', { class: 'ac-mod-toolbar' });
  if (cfg.search !== false) {
    const form = el('form', { class: 'ac-mod-search' });
    const inp = el('input', { type: 'search', maxlength: 80, placeholder: cfg.searchPlaceholder || '搜索…', 'aria-label': '搜索' });
    form.append(inp, el('button', { type: 'submit', class: 'pm-btn pm-btn-sm' }, '搜索'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      st.q = inp.value.trim();
      st.page = 1;
      load();
    });
    toolbar.appendChild(form);
  }
  for (const f of cfg.filters || []) {
    const chips = el('div', { class: 'pm-chips ac-mod-chips' });
    const mk = (v, label) =>
      el('button', {
        type: 'button',
        class: 'pm-chip' + (v === '' ? ' on' : ''),
        dataset: { v },
        onclick: () => {
          st.f[f.key] = v;
          st.page = 1;
          chips.querySelectorAll('.pm-chip').forEach((x) => x.classList.toggle('on', (x.dataset.v || '') === v));
          load();
        },
      }, label);
    chips.appendChild(mk('', '全部'));
    for (const o of f.options) chips.appendChild(mk(o.value, o.label));
    toolbar.appendChild(chips);
  }
  if (cfg.toolbarExtra) {
    for (const n of [].concat(cfg.toolbarExtra)) {
      if (!n) continue;
      n.classList.add('ac-mod-new');
      toolbar.appendChild(n);
    }
  }
  if (toolbar.childNodes.length) host.appendChild(toolbar);
  const listBox = el('div', { class: 'ac-mod-list' });
  const pager = el('div', { class: 'ac-mod-pager' });
  host.append(listBox, pager);

  async function load() {
    clear(listBox);
    listBox.appendChild(el('p', { class: 'pm-hint ac-mod-loading', text: '正在加载…' }));
    try {
      const qs = new URLSearchParams({ page: String(st.page), limit: '20' });
      if (st.q) qs.set('q', st.q);
      for (const [k, v] of Object.entries(st.f)) if (v) qs.set(k, v);
      const data = await api(typeof cfg.endpoint === 'function' ? cfg.endpoint(qs) : `${cfg.endpoint}?${qs.toString()}`);
      const items = data.items || [];
      const total = Number(data.total !== undefined ? data.total : items.length);
      clear(listBox);
      let showActions = false;
      if (cfg.rowActions) showActions = typeof cfg.canAct === 'function' ? !!cfg.canAct() : cfg.canAct !== false;
      listBox.appendChild(dataTable(cfg.columns, items, { actions: showActions ? (row) => cfg.rowActions(row, load) : null, empty: cfg.empty || '暂无数据' }));
      if (typeof cfg.onData === 'function') cfg.onData(data, items);
      renderPager(pager, total, st, (p) => {
        st.page = p;
        load();
      });
    } catch (err) {
      clear(listBox);
      listBox.appendChild(el('p', { class: 'pm-error', role: 'alert', text: '加载失败：' + ((err && err.message) || err) }));
    }
  }
  load();
  return { reload: load };
}

function mountCrud(host, spec) {
  const canCreate = spec.createPerm ? canAny([].concat(spec.createPerm)) : false;
  const canUpdate = spec.updatePerm ? canAny([].concat(spec.updatePerm)) : false;
  const canDelete = spec.deletePerm ? canAny([].concat(spec.deletePerm)) : false;
  const newBtn = canCreate ? rowBtn(spec.createLabel || '新建', () => openEdit(null), 'pm-btn-primary') : null;

  function openEdit(row) {
    openFormModal({
      title: (row ? '编辑' : '新建') + (spec.entityName || ''),
      fields: spec.fields,
      initial: row || {},
      intro: spec.formIntro,
      submitText: row ? '保存修改' : '创建',
      onSubmit: async (values) => {
        if (row) await api(`/admin/modules/${spec.resource}/${encodeURIComponent(row.id)}`, { method: 'PATCH', body: values });
        else await api(`/admin/modules/${spec.resource}`, { method: 'POST', body: values });
        toast(row ? '已保存' : '已创建');
        ctl.reload();
      },
    });
  }

  const ctl = mountList(host, {
    endpoint: `/admin/modules/${spec.resource}`,
    searchPlaceholder: spec.searchPlaceholder,
    filters: spec.filters,
    columns: spec.columns,
    empty: spec.empty,
    toolbarExtra: newBtn,
    canAct: () => canUpdate || canDelete || (spec.rowActions && spec.rowActions.some((a) => !a.perm || canAny([].concat(a.perm)))),
    rowActions: (row, reload) => {
      const btns = [];
      if (canUpdate) btns.push(rowBtn('编辑', () => openEdit(row)));
      for (const a of spec.rowActions || []) {
        if (a.perm && !canAny([].concat(a.perm))) continue;
        btns.push(rowBtn(a.label, async () => {
          try {
            await a.run(row, reload);
          } catch (e) {
            toast((e && e.message) || '操作失败', 'err');
          }
        }, a.variant || ''));
      }
      if (canDelete) {
        btns.push(rowBtn('删除', async () => {
          if (!window.confirm(`确定删除「${row[spec.labelKey] || row.name || row.title || row.id}」？此操作不可撤销。`)) return;
          try {
            await api(`/admin/modules/${spec.resource}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
            toast('已删除');
            reload();
          } catch (e) {
            toast((e && e.message) || '删除失败', 'err');
          }
        }, 'pm-btn-danger'));
      }
      return btns;
    },
  });
  return ctl;
}

function textCell(main, sub) {
  const box = el('div', { class: 'ac-mod-main' }, el('strong', { text: main || '—' }));
  if (sub) box.appendChild(el('small', { class: 'ac-hint', text: String(sub).slice(0, 90) }));
  return box;
}

function monoCell(v, max = 28) {
  const s = String(v || '');
  return el('span', { class: 'ac-mod-mono', title: s, text: s.length > max ? s.slice(0, max) + '…' : s || '—' });
}

function mountTabs(host, defs) {
  const allowed = defs.filter((t) => !t.perms || canAny(t.perms));
  const bar = el('div', { class: 'ac-mod-tabs pm-chips', role: 'tablist' });
  const pane = el('div', { class: 'ac-mod-pane' });
  host.append(bar, pane);
  let current = null;
  function activate(id) {
    let t = allowed.find((x) => x.id === id);
    if (!t) t = allowed[0];
    if (!t) {
      clear(pane);
      pane.appendChild(el('div', { class: 'ac-empty' }, '当前账号没有该模块下任何页签的查看权限，请联系安全策略管理员分配身份组。'));
      return;
    }
    current = t.id;
    bar.querySelectorAll('.pm-chip').forEach((b) => b.classList.toggle('on', b.dataset.tab === t.id));
    clear(pane);
    try {
      t.show(pane, activate);
    } catch (err) {
      clear(pane);
      pane.appendChild(el('p', { class: 'pm-error', role: 'alert', text: '加载失败：' + ((err && err.message) || err) }));
    }
  }
  for (const t of allowed) {
    bar.appendChild(el('button', { type: 'button', class: 'pm-chip', dataset: { tab: t.id }, onclick: () => activate(t.id) }, t.label));
  }
  activate(null);
  return { activate, current: () => current };
}

// ---------------- 文档与帮助 ----------------

const DOC_FIELDS = [
  { name: 'title', label: '标题', required: true, maxlength: 160, span2: true },
  { name: 'slug', label: 'Slug 标识', maxlength: 80, placeholder: '可留空，仅作外部引用' },
  { name: 'category', label: '分类', type: 'select', value: 'guide', options: [
    { value: 'guide', label: '使用指南' },
    { value: 'api', label: 'API 文档' },
    { value: 'faq', label: '常见问题' },
    { value: 'tutorial', label: '教程' },
    { value: 'changelog', label: '更新日志' },
  ] },
  { name: 'status', label: '状态', type: 'select', value: 'draft', options: [
    { value: 'draft', label: '草稿' },
    { value: 'published', label: '已发布' },
    { value: 'archived', label: '已归档' },
  ] },
  { name: 'tags', label: '标签（逗号分隔）', maxlength: 200 },
  { name: 'sort', label: '排序（越小越靠前）', type: 'number', value: 0 },
  { name: 'pinned', label: '置顶显示', type: 'checkbox' },
  { name: 'summary', label: '摘要', type: 'textarea', rows: 2, maxlength: 400 },
  { name: 'body', label: '正文', type: 'textarea', rows: 10, maxlength: 30000, placeholder: '支持纯文本 / Markdown 内容' },
];

function tagList(arr) {
  return el('div', { class: 'ac-mod-tags' }, ...(arr || []).slice(0, 5).map((t) => badge(t, 'muted')));
}

function renderContent(section) {
  clear(section);
  const exportBtn = permBtn('导出 JSON', 'content.doc.export', async () => {
    const data = await api('/admin/modules/docs?limit=100');
    downloadFile(`vaimod-docs-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data.items || [], null, 2), 'application/json');
    toast(`已导出 ${(data.items || []).length} 篇文档`);
  });
  section.appendChild(pageHead('文档与帮助', '维护文档中心的文章与帮助内容：草稿、发布、下线、归档、置顶、分类与标签。', exportBtn ? [exportBtn] : []));
  const host = el('div');
  section.appendChild(host);
  mountCrud(host, {
    resource: 'docs', entityName: '文档', createLabel: '新建文档', labelKey: 'title',
    createPerm: 'content.doc.create', updatePerm: 'content.doc.edit', deletePerm: 'content.doc.delete',
    fields: DOC_FIELDS,
    searchPlaceholder: '搜索标题 / 摘要 / 分类 / 标签',
    filters: [{ key: 'status', options: [{ value: 'published', label: '已发布' }, { value: 'draft', label: '草稿' }, { value: 'archived', label: '已归档' }] }],
    columns: [
      { label: '标题', render: (r) => textCell((r.pinned ? '置顶 · ' : '') + r.title, r.summary) },
      { label: '分类', render: (r) => { const c = DOC_FIELDS[2].options.find((o) => o.value === r.category); return badge(c ? c.label : r.category || '—', 'info'); } },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '标签', render: (r) => (r.tags && r.tags.length ? tagList(r.tags) : el('span', { class: 'ac-mod-muted', text: '—' })) },
      { label: '排序', render: (r) => String(r.sort ?? 0) },
      { label: '更新时间', render: (r) => fmtDate(r.updated_at) },
    ],
    rowActions: [
      { label: '发布', perm: 'content.doc.publish', run: async (r, reload) => { await api(`/admin/modules/docs/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { status: 'published' } }); toast('已发布'); reload(); } },
      { label: '下线', perm: 'content.doc.unpublish', run: async (r, reload) => { await api(`/admin/modules/docs/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { status: 'draft' } }); toast('已下线为草稿'); reload(); } },
    ],
  });
}

// ---------------- 社区管理 ----------------

const POST_STATUS = { published: ['已发布', 'ok'], hidden: ['已隐藏', 'warn'], deleted: ['已删除', 'err'], pending: ['待审核', 'info'] };

function communityOverviewTab(host) {
  clear(host);
  const stats = el('div', { class: 'ac-stats ac-mod-stats' });
  const msg = errBox();
  host.append(stats, msg);
  api('/admin/modules/community/overview')
    .then((d) => {
      stats.append(
        statCard('帖子总数', fmtNum(d.posts), 'blue', ICONS.icBox),
        statCard('已隐藏帖子', fmtNum(d.hidden), 'amber', ICONS.icAlert),
        statCard('评论总数', fmtNum(d.comments), 'cyan', ICONS.icStat),
        statCard('待处理举报', fmtNum(d.reports), 'red', ICONS.icAlert),
        statCard('待处理申诉', fmtNum(d.appeals), 'amber', ICONS.icClock),
        statCard('创作者申请待审', fmtNum(d.creatorPending), 'purple', ICONS.icUser),
        statCard('作品待审', fmtNum(d.worksPending), 'green', ICONS.icCheck),
        statCard('社区活动', fmtNum(d.events), 'blue', ICONS.icClock),
        statCard('话题', fmtNum(d.topics), 'cyan', ICONS.icBox),
      );
    })
    .catch((e) => showErr(msg, '加载失败：' + ((e && e.message) || e)));
}

function communityPostsTab(host) {
  const doAct = (r, action, okMsg, reload) => async () => {
    await api(`/admin/modules/community/posts/${encodeURIComponent(r.id)}/${action}`, { method: 'POST', body: {} });
    toast(okMsg);
    reload();
  };
  mountList(host, {
    endpoint: '/admin/modules/community/posts',
    searchPlaceholder: '搜索标题 / 正文 / 作者 / 分类',
    filters: [{ key: 'status', options: [{ value: 'published', label: '已发布' }, { value: 'hidden', label: '已隐藏' }, { value: 'deleted', label: '已删除' }] }],
    columns: [
      { label: '帖子', render: (r) => textCell(r.title || '(无标题)', r.body) },
      { label: '作者', render: (r) => r.authorName || r.authorId || '—' },
      { label: '分类', key: 'category' },
      { label: '状态', render: (r) => statusBadge(r.status, POST_STATUS) },
      { label: '互动', render: (r) => `赞 ${r.likes} · 评 ${r.comments} · 阅 ${r.views}` },
      { label: '发布时间', render: (r) => fmtDate(r.createdAt) },
    ],
    canAct: () => canAny(['community.post.pin', 'community.post.lock', 'community.post.unlock', 'community.post.hide', 'community.post.restore', 'community.post.delete.any']),
    rowActions: (r, reload) => [
      r.pinned
        ? permBtn('取消置顶', 'community.post.pin', doAct(r, 'unpin', '已取消置顶', reload))
        : permBtn('置顶', 'community.post.pin', doAct(r, 'pin', '已置顶', reload)),
      r.locked
        ? permBtn('解锁', 'community.post.unlock', doAct(r, 'unlock', '已解锁', reload))
        : permBtn('锁定', 'community.post.lock', doAct(r, 'lock', '已锁定', reload)),
      r.status !== 'hidden' ? permBtn('隐藏', 'community.post.hide', doAct(r, 'hide', '已隐藏', reload), 'pm-btn-ghost') : null,
      r.status !== 'published' ? permBtn('恢复', 'community.post.restore', doAct(r, 'restore', '已恢复', reload), 'pm-btn-ghost') : null,
      r.status !== 'deleted' ? permBtn('删除', 'community.post.delete.any', async () => {
        if (!window.confirm(`确定删除帖子「${r.title || r.id}」？`)) return;
        await doAct(r, 'delete', '已删除', reload)();
      }, 'pm-btn-danger') : null,
    ],
  });
}

function communityCommentsTab(host) {
  mountList(host, {
    endpoint: '/admin/modules/community/comments',
    searchPlaceholder: '搜索评论内容 / 作者',
    columns: [
      { label: '评论内容', render: (r) => textCell(r.body, `帖子 ${r.postId}`) },
      { label: '作者', key: 'authorName' },
      { label: '点赞', render: (r) => String(r.likes || 0) },
      { label: '状态', render: (r) => statusBadge(r.status, { published: ['正常', 'ok'], deleted: ['已删除', 'err'], hidden: ['已隐藏', 'warn'] }) },
      { label: '时间', render: (r) => fmtDate(r.createdAt) },
    ],
    canAct: () => can('community.comment.delete.any'),
    rowActions: (r, reload) => [
      r.status === 'deleted' ? null : permBtn('删除', 'community.comment.delete.any', async () => {
        if (!window.confirm('确定删除这条评论？')) return;
        await api(`/admin/modules/community/comments/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
        toast('评论已删除');
        reload();
      }, 'pm-btn-danger'),
    ],
  });
}

function communityReportsTab(host) {
  mountList(host, {
    endpoint: '/admin/modules/community/reports',
    search: false,
    filters: [{ key: 'status', options: [{ value: 'open', label: '待处理' }, { value: 'assigned', label: '已指派' }, { value: 'resolved', label: '已处理' }, { value: 'dismissed', label: '已驳回' }] }],
    columns: [
      { label: '举报对象', render: (r) => textCell(`${r.target_type || 'post'} · ${r.target_id || '—'}`, r.reason) },
      { label: '详情', render: (r) => (r.detail || '—') },
      { label: '举报人', render: (r) => r.reporter_name || r.reporter_id || '匿名' },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '处理人 / 说明', render: (r) => (r.handled_by ? `${r.handled_by}${r.resolution ? '：' + r.resolution : ''}` : '—') },
      { label: '时间', render: (r) => fmtDate(r.created_at) },
    ],
    canAct: () => canAny(['community.report.assign', 'community.report.handle', 'community.report.dismiss']),
    rowActions: (r, reload) => [
      r.status === 'open' || r.status === 'assigned'
        ? permBtn('指派', 'community.report.assign', async () => {
            const assignee = window.prompt('指派给（管理员用户名）', r.handled_by || '');
            if (assignee === null || !assignee.trim()) return;
            await api(`/admin/modules/community/reports/${encodeURIComponent(r.id)}/assign`, { method: 'POST', body: { assignee: assignee.trim() } });
            toast('已指派');
            reload();
          })
        : null,
      r.status !== 'resolved' && r.status !== 'dismissed'
        ? permBtn('处理', 'community.report.handle', async () => {
            const resolution = window.prompt('处理说明（可选）', r.resolution || '');
            if (resolution === null) return;
            await api(`/admin/modules/community/reports/${encodeURIComponent(r.id)}/resolve`, { method: 'POST', body: { resolution } });
            toast('举报已处理');
            reload();
          }, 'pm-btn-primary')
        : null,
      r.status !== 'resolved' && r.status !== 'dismissed'
        ? permBtn('驳回', 'community.report.dismiss', async () => {
            const resolution = window.prompt('驳回说明（可选）', '');
            if (resolution === null) return;
            await api(`/admin/modules/community/reports/${encodeURIComponent(r.id)}/dismiss`, { method: 'POST', body: { resolution } });
            toast('已驳回');
            reload();
          }, 'pm-btn-ghost')
        : null,
    ],
  });
}

function communityAppealsTab(host) {
  const act = (r, action, okMsg, reload, label, variant) =>
    permBtn(label, 'community.appeal.handle', async () => {
      const resolution = window.prompt(`${label}说明（可选）`, '');
      if (resolution === null) return;
      await api(`/admin/modules/community/appeals/${encodeURIComponent(r.id)}/${action}`, { method: 'POST', body: { resolution } });
      toast(okMsg);
      reload();
    }, variant);
  mountList(host, {
    endpoint: '/admin/modules/community/appeals',
    search: false,
    filters: [{ key: 'status', options: [{ value: 'open', label: '待处理' }, { value: 'approved', label: '已通过' }, { value: 'rejected', label: '已驳回' }] }],
    columns: [
      { label: '申诉对象', render: (r) => textCell(`${r.target_type || 'post'} · ${r.target_id || '—'}`, r.reason) },
      { label: '详情', render: (r) => r.detail || '—' },
      { label: '用户', render: (r) => r.user_id || '—' },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '处理说明', render: (r) => (r.resolution ? `${r.handled_by || ''}：${r.resolution}` : '—') },
      { label: '时间', render: (r) => fmtDate(r.created_at) },
    ],
    canAct: () => can('community.appeal.handle'),
    rowActions: (r, reload) => (r.status === 'open' ? [act(r, 'approve', '申诉已通过，相关帖子已恢复', reload, '通过', 'pm-btn-primary'), act(r, 'reject', '申诉已驳回', reload, '驳回', 'pm-btn-ghost')] : []),
  });
}

function communityCreatorTab(host) {
  mountList(host, {
    endpoint: '/admin/modules/community/creator-apps',
    search: false,
    filters: [{ key: 'status', options: [{ value: 'pending', label: '待审核' }, { value: 'approved', label: '已通过' }, { value: 'rejected', label: '已驳回' }] }],
    columns: [
      { label: '申请用户', render: (r) => textCell(r.username || r.user_id, r.field) },
      { label: '简介', render: (r) => r.intro || '—' },
      { label: '作品集', render: (r) => (Array.isArray(r.portfolio) && r.portfolio.length ? `${r.portfolio.length} 项` : '—') },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '审核备注', render: (r) => (r.note ? `${r.reviewed_by || ''}：${r.note}` : '—') },
      { label: '申请时间', render: (r) => fmtDate(r.created_at) },
    ],
    canAct: () => can('community.creator.verify'),
    rowActions: (r, reload) =>
      r.status === 'pending'
        ? [
            permBtn('通过', 'community.creator.verify', async () => {
              const note = window.prompt('通过备注（可选）', '');
              if (note === null) return;
              await api(`/admin/modules/community/creator-apps/${encodeURIComponent(r.id)}/approve`, { method: 'POST', body: { note } });
              toast('已通过创作者申请');
              reload();
            }, 'pm-btn-primary'),
            permBtn('驳回', 'community.creator.verify', async () => {
              const note = window.prompt('驳回原因（可选）', '');
              if (note === null) return;
              await api(`/admin/modules/community/creator-apps/${encodeURIComponent(r.id)}/reject`, { method: 'POST', body: { note } });
              toast('已驳回');
              reload();
            }, 'pm-btn-ghost'),
          ]
        : [],
  });
}

function communityWorksTab(host) {
  const act = (r, action, okMsg, reload, variant) => async () => {
    await api(`/admin/modules/community/works/${encodeURIComponent(r.id)}/${action}`, { method: 'POST', body: {} });
    toast(okMsg);
    reload();
  };
  mountList(host, {
    endpoint: '/admin/modules/community/works',
    searchPlaceholder: '搜索作品标题 / 作者 / 简介',
    filters: [{ key: 'status', options: [{ value: 'pending', label: '待审核' }, { value: 'published', label: '已发布' }, { value: 'hidden', label: '已隐藏' }, { value: 'deleted', label: '已删除' }] }],
    columns: [
      { label: '作品', render: (r) => textCell((r.featured ? '精选 · ' : '') + (r.title || '(无标题)'), r.summary) },
      { label: '作者', render: (r) => r.author_name || r.author_id || '—' },
      { label: '类型', render: (r) => badge(r.kind || 'plugin', 'info') },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '数据', render: (r) => `赞 ${r.likes || 0} · 阅 ${r.views || 0} · 下 ${r.downloads || 0}` },
      { label: '发布', render: (r) => fmtDate(r.created_at) },
    ],
    canAct: () => canAny(['community.work.feature', 'community.work.review', 'community.work.delete.any']),
    rowActions: (r, reload) => [
      r.featured
        ? permBtn('取消精选', 'community.work.feature', act(r, 'unfeature', '已取消精选', reload))
        : permBtn('精选', 'community.work.feature', act(r, 'feature', '已设为精选', reload)),
      r.status === 'pending' ? permBtn('通过', 'community.work.review', act(r, 'approve', '作品已通过', reload), 'pm-btn-primary') : null,
      r.status !== 'hidden' && r.status !== 'pending' ? permBtn('隐藏', 'community.work.review', act(r, 'hide', '作品已隐藏', reload), 'pm-btn-ghost') : null,
      r.status !== 'deleted' ? permBtn('删除', 'community.work.delete.any', async () => {
        if (!window.confirm(`确定删除作品「${r.title || r.id}」？`)) return;
        await act(r, 'delete', '作品已删除', reload)();
      }, 'pm-btn-danger') : null,
    ],
  });
}

function communityTopicsTab(host) {
  mountCrud(host, {
    resource: 'topics', entityName: '话题', createLabel: '新建话题', labelKey: 'name',
    createPerm: 'community.topic.manage', updatePerm: 'community.topic.manage', deletePerm: 'community.topic.manage',
    fields: [
      { name: 'name', label: '话题名称', required: true, maxlength: 60 },
      { name: 'slug', label: '标识 slug', required: true, maxlength: 40, placeholder: '小写字母、数字、中划线' },
      { name: 'color', label: '颜色', maxlength: 20, placeholder: 'blue / green / amber / red / purple…' },
      { name: 'icon', label: '图标', maxlength: 20, placeholder: '可留空' },
      { name: 'status', label: '状态', type: 'select', value: 'active', options: [{ value: 'active', label: '启用' }, { value: 'hidden', label: '隐藏' }] },
      { name: 'description', label: '简介', type: 'textarea', rows: 2, maxlength: 300 },
    ],
    searchPlaceholder: '搜索话题名称 / slug / 简介',
    filters: [{ key: 'status', options: [{ value: 'active', label: '启用' }, { value: 'hidden', label: '隐藏' }] }],
    columns: [
      { label: '话题', render: (r) => textCell((r.color ? `● ` : '') + r.name, r.description) },
      { label: '标识', render: (r) => monoCell(r.slug, 24) },
      { label: '帖子数', render: (r) => String(r.post_count || 0) },
      { label: '关注数', render: (r) => String(r.follower_count || 0) },
      { label: '状态', render: (r) => statusBadge(r.status, { active: ['启用', 'ok'], hidden: ['隐藏', 'warn'] }) },
      { label: '创建时间', render: (r) => fmtDate(r.created_at) },
    ],
  });
}

function communityEventsTab(host) {
  mountCrud(host, {
    resource: 'cevents', entityName: '社区活动', createLabel: '新建活动', labelKey: 'title',
    createPerm: 'community.event.manage', updatePerm: 'community.event.manage', deletePerm: 'community.event.delete',
    fields: [
      { name: 'title', label: '活动标题', required: true, maxlength: 120, span2: true },
      { name: 'mode', label: '形式', type: 'select', value: 'online', options: [{ value: 'online', label: '线上' }, { value: 'offline', label: '线下' }, { value: 'hybrid', label: '线上 + 线下' }] },
      { name: 'location', label: '地点 / 会议链接', maxlength: 120 },
      { name: 'starts_at', label: '开始时间', type: 'datetime', required: true },
      { name: 'ends_at', label: '结束时间', type: 'datetime' },
      { name: 'enroll_deadline', label: '报名截止', type: 'datetime' },
      { name: 'max_enroll', label: '人数上限（0 = 不限）', type: 'number', value: 0, min: 0 },
      { name: 'status', label: '状态', type: 'select', value: 'draft', options: [{ value: 'draft', label: '草稿' }, { value: 'published', label: '已发布' }, { value: 'canceled', label: '已取消' }, { value: 'ended', label: '已结束' }] },
      { name: 'cover', label: '封面图地址', maxlength: 300, placeholder: 'https://…' },
      { name: 'summary', label: '活动简介', type: 'textarea', rows: 3, maxlength: 500 },
    ],
    searchPlaceholder: '搜索活动标题 / 简介 / 地点',
    filters: [{ key: 'status', options: [{ value: 'draft', label: '草稿' }, { value: 'published', label: '已发布' }, { value: 'canceled', label: '已取消' }, { value: 'ended', label: '已结束' }] }],
    columns: [
      { label: '活动', render: (r) => textCell(r.title, r.summary) },
      { label: '形式', render: (r) => badge({ online: '线上', offline: '线下', hybrid: '混合' }[r.mode] || r.mode || '—', 'info') },
      { label: '地点', render: (r) => r.location || '—' },
      { label: '开始时间', render: (r) => fmtDate(r.starts_at) },
      { label: '报名', render: (r) => `${r.enrolled || 0}${r.max_enroll > 0 ? ' / ' + r.max_enroll : ''}` },
      { label: '状态', render: (r) => statusBadge(r.status) },
    ],
  });
}

function renderCommunity(section) {
  clear(section);
  section.appendChild(pageHead('社区管理', 'VaIMod 社区的运营与治理：帖子（置顶 / 锁定 / 隐藏 / 删除）、评论、举报、申诉、创作者申请、作品审核、话题与活动。'));
  const host = el('div');
  section.appendChild(host);
  mountTabs(host, [
    { id: 'overview', label: '概览', perms: ['community.feed.view', 'community.post.view', 'community.stats.view', 'community.report.view'], show: communityOverviewTab },
    { id: 'posts', label: '帖子', perms: ['community.post.view', 'community.feed.view', 'community.stats.view'], show: communityPostsTab },
    { id: 'comments', label: '评论', perms: ['community.comment.moderate', 'community.post.view', 'community.stats.view'], show: communityCommentsTab },
    { id: 'reports', label: '举报', perms: ['community.report.view', 'community.post.view', 'community.stats.view'], show: communityReportsTab },
    { id: 'appeals', label: '申诉', perms: ['community.appeal.handle', 'community.stats.view'], show: communityAppealsTab },
    { id: 'creators', label: '创作者申请', perms: ['community.creator.verify', 'community.stats.view'], show: communityCreatorTab },
    { id: 'works', label: '作品', perms: ['community.work.review', 'community.post.view', 'community.stats.view'], show: communityWorksTab },
    { id: 'topics', label: '话题', perms: ['community.feed.view', 'community.topic.manage'], show: communityTopicsTab },
    { id: 'events', label: '活动', perms: ['community.event.manage'], show: communityEventsTab },
  ]);
}

// ---------------- 积分与激励 ----------------

function gameOverviewTab(host) {
  clear(host);
  const stats = el('div', { class: 'ac-stats ac-mod-stats' });
  const msg = errBox();
  host.append(stats, msg);
  api('/admin/modules/game/overview')
    .then((d) => {
      stats.append(
        statCard('进行中的任务', fmtNum(d.tasks), 'blue', ICONS.icCheck),
        statCard('上架商品', fmtNum(d.shop), 'green', ICONS.icBox),
        statCard('有积分用户', fmtNum(d.pointUsers), 'purple', ICONS.icUser),
        statCard('积分总量', fmtNum(d.pointsTotal), 'amber', ICONS.icStat),
        statCard('积分变动记录', fmtNum(d.logs), 'cyan', ICONS.icClock),
      );
    })
    .catch((e) => showErr(msg, '加载失败：' + ((e && e.message) || e)));
}

function gamePointsTab(host) {
  const adjustBtn = permBtn('调整积分', 'game.point.adjust', () => {
    openFormModal({
      title: '调整用户积分',
      intro: '正数为增加、负数为扣减；调整会写入积分变动记录并记入审计日志。',
      fields: [
        { name: 'username', label: '用户名', required: true, maxlength: 40, placeholder: '输入用户名（@name）' },
        { name: 'delta', label: '变动值', type: 'number', required: true, value: 10, hint: '例如 10 或 -5' },
        { name: 'reason', label: '调整原因', required: true, maxlength: 200, span2: true, placeholder: '例如：活动奖励 / 违规扣减' },
      ],
      submitText: '确认调整',
      onSubmit: async (v) => {
        const res = await api('/admin/modules/game/points/adjust', { method: 'POST', body: v });
        toast(`已调整：${res.username} ${res.delta > 0 ? '+' : ''}${res.delta}，当前积分 ${res.balance}`);
        gamePointsTab(host);
      },
    });
  }, 'pm-btn-primary');
  mountList(host, {
    endpoint: '/admin/modules/game/points',
    searchPlaceholder: '搜索用户名 / 原因 / 操作人',
    toolbarExtra: adjustBtn,
    columns: [
      { label: '用户', render: (r) => textCell(r.username || r.userId, r.userId) },
      { label: '变动', render: (r) => el('strong', { class: r.delta >= 0 ? 'ac-mod-plus' : 'ac-mod-minus', text: `${r.delta > 0 ? '+' : ''}${r.delta}` }) },
      { label: '变动后余额', render: (r) => fmtNum(r.balanceAfter) },
      { label: '原因', render: (r) => r.reason || '—' },
      { label: '操作人', render: (r) => r.actor || '—' },
      { label: '时间', render: (r) => fmtDate(r.createdAt) },
    ],
  });
}

function gameLeaderboardTab(host) {
  mountList(host, {
    endpoint: '/admin/modules/game/leaderboard?limit=50',
    search: false,
    columns: [
      { label: '排名', render: (r) => badge(`#${r.rank}`, r.rank <= 3 ? 'ok' : 'muted') },
      { label: '用户', render: (r) => textCell(r.username || r.userId, r.userId) },
      { label: '积分', render: (r) => fmtNum(r.points) },
      { label: '经验', render: (r) => fmtNum(r.exp) },
      { label: '更新时间', render: (r) => fmtDate(r.updatedAt) },
    ],
  });
}

function renderGame(section) {
  clear(section);
  section.appendChild(pageHead('积分与激励', '管理积分规则、激励任务、积分商城商品、排行榜与用户积分调整。'));
  const host = el('div');
  section.appendChild(host);
  mountTabs(host, [
    { id: 'overview', label: '概览', perms: ['game.point.view', 'game.task.view', 'game.shop.view', 'game.level.view'], show: gameOverviewTab },
    { id: 'tasks', label: '激励任务', perms: ['game.task.view'], show: (pane) => mountCrud(pane, {
      resource: 'tasks', entityName: '任务', createLabel: '新建任务', labelKey: 'title',
      createPerm: 'game.task.create', updatePerm: 'game.task.edit', deletePerm: 'game.task.delete',
      fields: [
        { name: 'title', label: '任务名称', required: true, maxlength: 120, span2: true },
        { name: 'kind', label: '任务类型', type: 'select', value: 'daily', options: [{ value: 'daily', label: '每日任务' }, { value: 'weekly', label: '每周任务' }, { value: 'once', label: '一次性任务' }, { value: 'achievement', label: '成就任务' }] },
        { name: 'status', label: '状态', type: 'select', value: 'active', options: [{ value: 'active', label: '启用' }, { value: 'paused', label: '暂停' }] },
        { name: 'reward_points', label: '奖励积分', type: 'number', value: 10, min: 0 },
        { name: 'reward_exp', label: '奖励经验', type: 'number', value: 0, min: 0 },
        { name: 'sort', label: '排序（越小越靠前）', type: 'number', value: 0 },
        { name: 'description', label: '任务说明', type: 'textarea', rows: 2, maxlength: 1000 },
      ],
      searchPlaceholder: '搜索任务名称 / 说明 / 类型',
      filters: [{ key: 'status', options: [{ value: 'active', label: '启用' }, { value: 'paused', label: '暂停' }] }],
      columns: [
        { label: '任务', render: (r) => textCell(r.title, r.description) },
        { label: '类型', render: (r) => badge({ daily: '每日', weekly: '每周', once: '一次性', achievement: '成就' }[r.kind] || r.kind, 'info') },
        { label: '奖励', render: (r) => `${fmtNum(r.reward_points)} 积分 · ${fmtNum(r.reward_exp)} 经验` },
        { label: '状态', render: (r) => statusBadge(r.status) },
        { label: '排序', render: (r) => String(r.sort ?? 0) },
      ],
    }) },
    { id: 'rules', label: '积分规则', perms: ['game.point.view'], show: (pane) => mountCrud(pane, {
      resource: 'rules', entityName: '积分规则', createLabel: '新建规则', labelKey: 'action',
      createPerm: 'game.point.rule.manage', updatePerm: 'game.point.rule.manage', deletePerm: 'game.point.rule.manage',
      fields: [
        { name: 'action', label: '行为标识', required: true, maxlength: 60, placeholder: '例如 post.create / checkin.daily' },
        { name: 'label', label: '展示名称', maxlength: 80, placeholder: '例如 每日签到' },
        { name: 'points', label: '积分变动', type: 'number', value: 5, hint: '正数奖励、负数扣除' },
        { name: 'enabled', label: '启用该规则', type: 'checkbox', value: true },
      ],
      searchPlaceholder: '搜索行为标识 / 名称',
      columns: [
        { label: '行为标识', render: (r) => monoCell(r.action, 40) },
        { label: '展示名称', key: 'label' },
        { label: '积分变动', render: (r) => el('strong', { class: r.points >= 0 ? 'ac-mod-plus' : 'ac-mod-minus', text: `${r.points > 0 ? '+' : ''}${r.points}` }) },
        { label: '状态', render: (r) => (r.enabled ? badge('已启用', 'ok') : badge('已停用', 'muted')) },
        { label: '更新时间', render: (r) => fmtDate(r.updated_at) },
      ],
    }) },
    { id: 'shop', label: '积分商城', perms: ['game.shop.view'], show: (pane) => mountCrud(pane, {
      resource: 'shop', entityName: '商品', createLabel: '新建商品', labelKey: 'name',
      createPerm: 'game.shop.item.manage', updatePerm: 'game.shop.item.manage', deletePerm: 'game.shop.item.manage',
      fields: [
        { name: 'name', label: '商品名称', required: true, maxlength: 100, span2: true },
        { name: 'cost_points', label: '所需积分', type: 'number', value: 100, min: 0 },
        { name: 'stock', label: '库存（-1 = 不限）', type: 'number', value: -1, min: -1 },
        { name: 'status', label: '状态', type: 'select', value: 'on', options: [{ value: 'on', label: '上架' }, { value: 'off', label: '下架' }] },
        { name: 'sort', label: '排序', type: 'number', value: 0 },
        { name: 'icon', label: '图标（emoji 或图片地址）', maxlength: 200, span2: true },
        { name: 'description', label: '商品说明', type: 'textarea', rows: 2, maxlength: 800 },
      ],
      searchPlaceholder: '搜索商品名称 / 说明',
      filters: [{ key: 'status', options: [{ value: 'on', label: '上架' }, { value: 'off', label: '下架' }] }],
      columns: [
        { label: '商品', render: (r) => textCell((r.icon ? r.icon + ' ' : '') + r.name, r.description) },
        { label: '所需积分', render: (r) => fmtNum(r.cost_points) },
        { label: '库存', render: (r) => (Number(r.stock) < 0 ? '不限' : String(r.stock)) },
        { label: '状态', render: (r) => statusBadge(r.status, { on: ['上架', 'ok'], off: ['下架', 'muted'] }) },
        { label: '排序', render: (r) => String(r.sort ?? 0) },
      ],
    }) },
    { id: 'points', label: '积分记录', perms: ['game.point.view'], show: gamePointsTab },
    { id: 'leaderboard', label: '排行榜', perms: ['game.point.view', 'game.level.view'], show: gameLeaderboardTab },
  ]);
}

// ---------------- 通知与私信 ----------------

function renderNotify(section) {
  clear(section);
  section.appendChild(pageHead('通知与私信', '向全站、管理员、指定角色或单个用户发送站内通知；管理通知模板、查看发送记录与我的通知。'));
  const stats = el('div', { class: 'ac-stats ac-mod-stats' });
  section.appendChild(stats);
  api('/admin/modules/notify/overview')
    .then((d) => {
      stats.append(
        statCard('通知模板', fmtNum(d.templates), 'blue', ICONS.icBox),
        statCard('启用模板', fmtNum(d.templatesEnabled), 'green', ICONS.icCheck),
        statCard('发送记录', fmtNum(d.messages), 'purple', ICONS.icNotify),
        statCard('累计触达', fmtNum(d.deliveredTotal), 'amber', ICONS.icUser),
      );
    })
    .catch(() => {});
  const host = el('div');
  section.appendChild(host);
  mountTabs(host, [
    { id: 'send', label: '发送通知', perms: ['notify.send', 'notify.broadcast'], show: notifySendTab },
    { id: 'history', label: '发送记录', perms: ['notify.inbox.view'], show: notifyHistoryTab },
    { id: 'templates', label: '通知模板', perms: ['notify.template.manage'], show: notifyTemplatesTab },
    { id: 'inbox', label: '我的通知', perms: ['notify.inbox.view'], show: notifyInboxTab },
  ]);
}

function notifySendTab(host) {
  clear(host);
  const wrap = el('div', { class: 'ac-mod-split' });
  const form = buildForm([
    { name: 'title', label: '通知标题', required: true, maxlength: 160, span2: true },
    { name: 'audience', label: '接收对象', type: 'select', value: 'all', options: [
      { value: 'all', label: '全站用户' },
      { value: 'admins', label: '全体管理员' },
      { value: 'role', label: '指定角色' },
      { value: 'user', label: '指定用户' },
    ] },
    { name: 'target', label: '目标（角色名或用户名）', maxlength: 60, placeholder: '角色：developer / admin；用户：@name' },
    { name: 'body', label: '通知正文', type: 'textarea', rows: 5, maxlength: 4000 },
  ]);
  form.__submitBtn.textContent = '发送通知';
  const result = el('div', { class: 'ac-mod-result', hidden: true });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr(form.__msg, '');
    result.hidden = true;
    const values = form.__values();
    if (!values.title.trim()) return showErr(form.__msg, '请填写通知标题');
    form.__submitBtn.disabled = true;
    try {
      const res = await api('/admin/modules/notify/send', { method: 'POST', body: values });
      toast(`通知已发送，触达 ${res.delivered} 人`);
      clear(result);
      result.hidden = false;
      result.append(badge('已发送', 'ok'), el('span', { text: ` 编号 ${res.id} · 受众 ${res.audience}${res.target ? ':' + res.target : ''} · 触达 ${res.delivered} 人` }));
      const titleInput = form.querySelector('[name="title"]');
      const bodyInput = form.querySelector('[name="body"]');
      if (titleInput) titleInput.value = '';
      if (bodyInput) bodyInput.value = '';
    } catch (err) {
      showErr(form.__msg, (err && err.message) || '发送失败');
    } finally {
      form.__submitBtn.disabled = false;
    }
  });
  form.appendChild(result);
  const left = card('新建通知', '发送后立即写入「发送记录」与「我的通知」', form);
  const right = card('受众说明', null,
    el('ul', { class: 'ac-mod-hint-list' },
      el('li', { text: '全站 / 管理员 / 指定角色 需要「广播通知」权限（notify.broadcast）。' }),
      el('li', { text: '指定用户只需「发送站内通知」权限；发给全站、管理员或角色需要「全站通知广播」权限。' }),
      el('li', { text: '通知发送后会写入对方的「我的通知」并计入未读数，目前仅支持站内通知。' }),
      el('li', { text: '所有发送操作都会写入审计日志，可在「审计日志」页按 notify 筛选。' }),
    ),
  );
  wrap.append(left, right);
  host.appendChild(wrap);
}

function notifyHistoryTab(host) {
  mountList(host, {
    endpoint: '/admin/modules/notify/messages',
    searchPlaceholder: '搜索通知标题 / 正文',
    filters: [
      { key: 'audience', options: [{ value: 'all', label: '全站' }, { value: 'admins', label: '管理员' }, { value: 'role', label: '角色' }, { value: 'user', label: '指定用户' }] },
      { key: 'status', options: [{ value: 'sent', label: '已发送' }, { value: 'draft', label: '草稿' }] },
    ],
    columns: [
      { label: '通知', render: (r) => textCell(r.title, r.body) },
      { label: '受众', render: (r) => badge({ all: '全站', admins: '管理员', role: '角色', user: '指定用户' }[r.audience] || r.audience, 'info') },
      { label: '目标', render: (r) => r.target || '—' },
      { label: '触达', render: (r) => fmtNum(r.delivered) },
      { label: '发送人', render: (r) => r.created_by || '—' },
      { label: '时间', render: (r) => fmtDate(r.created_at) },
    ],
    canAct: () => can('notify.delete'),
    rowActions: (r, reload) => [
      permBtn('删除', 'notify.delete', async () => {
        if (!window.confirm(`确定删除通知记录「${r.title}」？`)) return;
        await api(`/admin/modules/messages/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
        toast('已删除');
        reload();
      }, 'pm-btn-danger'),
    ],
  });
}

function notifyTemplatesTab(host) {
  mountCrud(host, {
    resource: 'templates', entityName: '通知模板', createLabel: '新建模板', labelKey: 'name',
    createPerm: 'notify.template.manage', updatePerm: 'notify.template.manage', deletePerm: 'notify.template.manage',
    fields: [
      { name: 'name', label: '模板名称', required: true, maxlength: 80, span2: true },
      { name: 'event', label: '触发事件', maxlength: 60, placeholder: '例如 ticket.replied / plugin.approved' },
      { name: 'title', label: '模板标题', maxlength: 160, span2: true, placeholder: '支持占位符，例如 {username}' },
      { name: 'body', label: '模板正文', type: 'textarea', rows: 4, maxlength: 4000 },
      { name: 'enabled', label: '启用该模板', type: 'checkbox', value: true },
    ],
    searchPlaceholder: '搜索模板名称 / 事件 / 标题',
    filters: [],
    columns: [
      { label: '模板', render: (r) => textCell(r.name, r.title) },
      { label: '事件', render: (r) => monoCell(r.event || '—', 28) },
      { label: '状态', render: (r) => (r.enabled ? badge('启用', 'ok') : badge('停用', 'muted')) },
      { label: '更新时间', render: (r) => fmtDate(r.updated_at) },
    ],
  });
}

function notifyInboxTab(host) {
  clear(host);
  const box = el('div', { class: 'ac-mod-listbox' });
  const msg = errBox();
  host.append(msg, box);
  api('/admin/modules/notify/inbox?limit=30')
    .then((d) => {
      clear(box);
      box.appendChild(el('p', { class: 'pm-hint', text: `共 ${d.items.length} 条 · 未读 ${d.unread} 条` }));
      if (!d.items.length) {
        box.appendChild(el('div', { class: 'ac-empty' }, '还没有收到通知'));
        return;
      }
      for (const m of d.items) {
        box.appendChild(
          el('div', { class: 'ac-mod-inbox-item' + (m.readAt ? '' : ' unread') },
            el('div', { class: 'ac-mod-inbox-head' }, el('strong', { text: m.title }), m.broadcast ? badge('全站广播', 'info') : badge('个人', 'muted'), el('span', { class: 'ac-mod-muted', text: fmtDate(m.createdAt) })),
            m.body ? el('div', { class: 'ac-mod-inbox-body', text: m.body }) : null,
          ),
        );
      }
    })
    .catch((e) => showErr(msg, '加载失败：' + ((e && e.message) || e)));
}

// ---------------- 客服与工单 ----------------

const PRIORITY_BADGE = {
  urgent: ['紧急', 'err'],
  high: ['高', 'warn'],
  normal: ['普通', 'info'],
  low: ['低', 'muted'],
};

function priorityBadge(p) {
  const def = PRIORITY_BADGE[p] || [p || '普通', 'muted'];
  return badge(def[0], def[1]);
}

function renderSupport(section) {
  clear(section);
  section.appendChild(pageHead('客服工单', '处理用户工单：查看详情与对话、指派负责人、调整优先级、回复（支持内部备注）与快捷回复模板。'));
  const stats = el('div', { class: 'ac-stats ac-mod-stats' });
  section.appendChild(stats);
  const loadStats = () =>
    api('/admin/modules/support/overview')
      .then((d) => {
        clear(stats);
        stats.append(
          statCard('待处理', fmtNum(d.open), 'blue', ICONS.icSupport),
          statCard('等待用户回复', fmtNum(d.pending), 'amber', ICONS.icClock),
          statCard('已解决', fmtNum(d.resolved), 'green', ICONS.icCheck),
          statCard('已关闭', fmtNum(d.closed), 'cyan', ICONS.icBox),
          statCard('高优先级未结', fmtNum(d.high), 'red', ICONS.icAlert),
          statCard('快捷回复', fmtNum(d.canned), 'purple', ICONS.icStat),
        );
      })
      .catch(() => {});
  loadStats();
  const host = el('div');
  section.appendChild(host);
  mountTabs(host, [
    { id: 'tickets', label: '工单', perms: ['support.ticket.view', 'support.ticket.create'], show: (pane) => supportTicketsTab(pane, loadStats) },
    { id: 'canned', label: '快捷回复', perms: ['support.ticket.view'], show: supportCannedTab },
  ]);
}

function supportTicketsTab(host, loadStats) {
  const newBtn = permBtn('新建工单', 'support.ticket.create', () => {
    openFormModal({
      title: '新建工单',
      fields: [
        { name: 'subject', label: '主题', required: true, maxlength: 140, span2: true },
        { name: 'category', label: '分类', maxlength: 40, value: 'general', placeholder: 'general / bug / account / payment…' },
        { name: 'priority', label: '优先级', type: 'select', value: 'normal', options: [{ value: 'low', label: '低' }, { value: 'normal', label: '普通' }, { value: 'high', label: '高' }, { value: 'urgent', label: '紧急' }] },
        { name: 'username', label: '提交用户（可选）', maxlength: 40, placeholder: '留空表示由当前管理员提交' },
        { name: 'body', label: '问题描述', type: 'textarea', rows: 5, maxlength: 8000 },
      ],
      submitText: '创建工单',
      onSubmit: async (v) => {
        await api('/admin/modules/support/tickets', { method: 'POST', body: v });
        toast('工单已创建');
        loadStats();
        ctl.reload();
      },
    });
  }, 'pm-btn-primary');

  const ctl = mountList(host, {
    endpoint: '/admin/modules/support/tickets',
    searchPlaceholder: '搜索主题 / 正文 / 提交人 / 工单号',
    filters: [
      { key: 'status', options: [{ value: 'open', label: '待处理' }, { value: 'pending', label: '等待回复' }, { value: 'resolved', label: '已解决' }, { value: 'closed', label: '已关闭' }] },
      { key: 'priority', options: [{ value: 'urgent', label: '紧急' }, { value: 'high', label: '高' }, { value: 'normal', label: '普通' }, { value: 'low', label: '低' }] },
    ],
    toolbarExtra: newBtn,
    columns: [
      { label: '工单', render: (r) => textCell(r.subject, r.body) },
      { label: '提交人', render: (r) => r.username || r.user_id || '—' },
      { label: '分类', render: (r) => badge(r.category || 'general', 'muted') },
      { label: '优先级', render: (r) => priorityBadge(r.priority) },
      { label: '状态', render: (r) => statusBadge(r.status) },
      { label: '负责人', render: (r) => r.assignee || '未指派' },
      { label: '更新时间', render: (r) => fmtDate(r.updated_at) },
    ],
    canAct: () => true,
    rowActions: (r, reload) => [
      rowBtn('详情', () => openTicketDialog(r.id, reload, loadStats), 'pm-btn-primary'),
      r.status !== 'resolved' && r.status !== 'closed'
        ? permBtn('解决', 'support.ticket.close', async () => {
            await api(`/admin/modules/support/tickets/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { status: 'resolved' } });
            toast('工单已标记为已解决');
            loadStats();
            reload();
          })
        : null,
      r.status === 'resolved' && can('support.ticket.close')
        ? permBtn('关闭', 'support.ticket.close', async () => {
            await api(`/admin/modules/support/tickets/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { status: 'closed' } });
            toast('工单已关闭');
            loadStats();
            reload();
          }, 'pm-btn-ghost')
        : null,
      (r.status === 'resolved' || r.status === 'closed')
        ? permBtn('重开', 'support.ticket.reopen', async () => {
            await api(`/admin/modules/support/tickets/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { status: 'open' } });
            toast('工单已重新打开');
            loadStats();
            reload();
          }, 'pm-btn-ghost')
        : null,
      permBtn('删除', 'support.ticket.delete', async () => {
        if (!window.confirm(`确定删除工单「${r.subject}」及其全部回复？`)) return;
        await api(`/admin/modules/support/tickets/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
        toast('工单已删除');
        loadStats();
        reload();
      }, 'pm-btn-danger'),
    ],
  });
}

async function openTicketDialog(id, reloadList, loadStats) {
  let data;
  try {
    data = await api(`/admin/modules/support/tickets/${encodeURIComponent(id)}`);
  } catch (e) {
    toast((e && e.message) || '加载工单失败', 'err');
    return;
  }
  const t = data.ticket || {};
  const replies = data.replies || [];
  const refresh = () => openTicketDialog(id, reloadList, loadStats);
  const wrap = el('div', { class: 'ac-mod-ticket' });

  wrap.appendChild(
    el('div', { class: 'ac-mod-ticket-head' },
      el('div', { class: 'ac-mod-main' },
        el('strong', { text: t.subject || '(无主题)' }),
        el('small', { class: 'ac-hint', text: `#${t.id} · 提交人 ${t.username || t.user_id || '—'} · 分类 ${t.category || 'general'} · 创建于 ${fmtDate(t.created_at)}` }),
      ),
      el('div', { class: 'ac-mod-tags' }, statusBadge(t.status), priorityBadge(t.priority), t.assignee ? badge(`负责人 ${t.assignee}`, 'info') : null),
    ),
  );
  wrap.appendChild(el('div', { class: 'ac-mod-ticket-body', text: t.body || '（无正文）' }));

  const bar = el('div', { class: 'ac-mod-toolbar' });
  if (can('support.ticket.priority')) {
    const sel = el('select', { class: 'ac-mod-select', 'aria-label': '优先级' });
    for (const [v, l] of [['low', '低'], ['normal', '普通'], ['high', '高'], ['urgent', '紧急']]) {
      const o = el('option', { value: v }, l);
      if (t.priority === v) o.selected = true;
      sel.appendChild(o);
    }
    const btn = rowBtn('保存优先级', async () => {
      try {
        await api(`/admin/modules/support/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: { priority: sel.value } });
        toast('优先级已更新');
        if (loadStats) loadStats();
        if (reloadList) reloadList();
        refresh();
      } catch (e) {
        toast((e && e.message) || '操作失败', 'err');
      }
    });
    bar.append(sel, btn);
  }
  if (can('support.ticket.assign')) {
    const inp = el('input', { type: 'text', maxlength: 60, placeholder: '指派给（用户名）', value: t.assignee || '' });
    const btn = rowBtn('指派', async () => {
      try {
        await api(`/admin/modules/support/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: { assignee: inp.value.trim() } });
        toast(inp.value.trim() ? `已指派给 ${inp.value.trim()}` : '已取消指派');
        if (reloadList) reloadList();
        refresh();
      } catch (e) {
        toast((e && e.message) || '操作失败', 'err');
      }
    });
    bar.append(inp, btn);
  }
  const stateBtn = (label, next, perm, variant) =>
    permBtn(label, perm, async () => {
      await api(`/admin/modules/support/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: next } });
      toast('工单状态已更新');
      if (loadStats) loadStats();
      if (reloadList) reloadList();
      refresh();
    }, variant);
  if (t.status !== 'resolved' && t.status !== 'closed') {
    const b1 = stateBtn('标记已解决', 'resolved', 'support.ticket.close', 'pm-btn-primary');
    const b2 = stateBtn('关闭工单', 'closed', 'support.ticket.close', 'pm-btn-ghost');
    if (b1) bar.appendChild(b1);
    if (b2) bar.appendChild(b2);
  } else {
    const b = stateBtn('重新打开', 'open', 'support.ticket.reopen', 'pm-btn-ghost');
    if (b) bar.appendChild(b);
  }
  if (bar.childNodes.length) wrap.appendChild(bar);

  wrap.appendChild(el('h4', { class: 'ac-mod-subtitle', text: `对话记录（${replies.length}）` }));
  const list = el('div', { class: 'ac-mod-replies' });
  if (!replies.length) list.appendChild(el('p', { class: 'pm-hint', text: '还没有回复' }));
  for (const r of replies) {
    list.appendChild(
      el('div', { class: 'ac-mod-reply' + (r.internal ? ' internal' : '') },
        el('div', { class: 'ac-mod-reply-head' },
          el('span', {}, el('strong', { text: r.author_name || r.author || '—' }), r.internal ? badge('内部备注', 'warn') : null),
          el('span', { text: fmtDate(r.created_at) }),
        ),
        el('div', { class: 'ac-mod-reply-body', text: r.body || '' }),
      ),
    );
  }
  wrap.appendChild(list);

  if (can('support.ticket.reply')) {
    const replyBox = el('div', { class: 'ac-mod-reply-form' });
    const ta = el('textarea', { rows: 3, maxlength: 8000, placeholder: '输入回复内容…' });
    const row = el('div', { class: 'ac-mod-toolbar' });
    const internalLbl = el('label', { class: 'ac-mod-checkfield' });
    const internal = el('input', { type: 'checkbox' });
    internalLbl.append(internal, el('span', { text: '内部备注（用户不可见）' }));
    const canned = el('select', { class: 'ac-mod-select', 'aria-label': '插入快捷回复' });
    canned.appendChild(el('option', { value: '' }, '插入快捷回复…'));
    row.append(internalLbl, canned);
    const sendBtn = rowBtn('发送回复', async () => {
      const body = ta.value.trim();
      if (!body) return toast('请填写回复内容', 'err');
      sendBtn.disabled = true;
      try {
        await api(`/admin/modules/support/tickets/${encodeURIComponent(id)}/replies`, { method: 'POST', body: { body, internal: internal.checked } });
        toast('回复已发送');
        ta.value = '';
        if (loadStats) loadStats();
        if (reloadList) reloadList();
        refresh();
      } catch (e) {
        toast((e && e.message) || '发送失败', 'err');
        sendBtn.disabled = false;
      }
    }, 'pm-btn-primary');
    row.appendChild(sendBtn);
    replyBox.append(ta, row);

    if (can('support.ticket.view')) {
      api('/admin/modules/canned?limit=50')
        .then((d) => {
          for (const c of d.items || []) {
            const o = el('option', { value: c.id }, `${c.title}${c.category ? `（${c.category}）` : ''}`);
            o.dataset.body = c.body || '';
            canned.appendChild(o);
          }
          canned.addEventListener('change', () => {
            const opt = canned.selectedOptions[0];
            if (opt && opt.value) ta.value = opt.dataset.body || '';
            canned.value = '';
          });
        })
        .catch(() => {});
    }
    wrap.appendChild(replyBox);
  }

  openModal(`工单详情 #${t.id}`, wrap);
}

function supportCannedTab(host) {
  mountCrud(host, {
    resource: 'canned', entityName: '快捷回复', createLabel: '新建快捷回复', labelKey: 'title',
    createPerm: 'support.ticket.canned', updatePerm: 'support.ticket.canned', deletePerm: 'support.ticket.canned',
    fields: [
      { name: 'title', label: '标题', required: true, maxlength: 100, span2: true },
      { name: 'category', label: '分类', maxlength: 40, value: 'general' },
      { name: 'body', label: '回复内容', type: 'textarea', rows: 4, required: true, maxlength: 4000 },
    ],
    searchPlaceholder: '搜索标题 / 内容 / 分类',
    columns: [
      { label: '标题', render: (r) => textCell(r.title, r.body) },
      { label: '分类', render: (r) => badge(r.category || 'general', 'muted') },
      { label: '创建时间', render: (r) => fmtDate(r.created_at) },
    ],
  });
}

// ---------------- 数据分析 ----------------

let analyticsDays = 14;

function renderAnalytics(section) {
  clear(section);
  const body = el('div');
  const daysSelect = el('select', { class: 'ac-mod-select', 'aria-label': '统计周期' });
  for (const d of [7, 14, 30, 60, 90]) {
    const o = el('option', { value: String(d) }, `近 ${d} 天`);
    if (d === analyticsDays) o.selected = true;
    daysSelect.appendChild(o);
  }
  daysSelect.addEventListener('change', () => {
    analyticsDays = Number(daysSelect.value) || 14;
    loadAnalytics(body);
  });
  const refreshBtn = rowBtn('刷新', () => loadAnalytics(body), 'pm-btn-ghost');
  const exportBtn = permBtn('导出 CSV', 'analytics.report.export', async () => {
    const d = await api(`/admin/modules/analytics/export?days=${analyticsDays}`);
    downloadFile(d.filename || 'vaimod-analytics.csv', d.csv || '', 'text/csv;charset=utf-8');
    toast('已导出 CSV');
  });
  section.appendChild(pageHead('数据分析', '用户、插件、社区、工单与审计的综合趋势；支持切换统计周期、导出 CSV 与保存常用报表。', [daysSelect, refreshBtn, exportBtn].filter(Boolean)));
  section.appendChild(body);
  loadAnalytics(body);
}

async function loadAnalytics(host) {
  clear(host);
  host.appendChild(el('p', { class: 'pm-hint ac-mod-loading', text: '正在汇总数据…' }));
  let d;
  try {
    d = await api(`/admin/modules/analytics/overview?days=${analyticsDays}`);
  } catch (e) {
    clear(host);
    host.appendChild(el('p', { class: 'pm-error', role: 'alert', text: '加载失败：' + ((e && e.message) || e) }));
    return;
  }
  clear(host);
  const t = d.totals || {};
  const stats = el('div', { class: 'ac-stats ac-mod-stats' });
  stats.append(
    statCard('用户总数', fmtNum(t.users), 'blue', ICONS.icUser),
    statCard('插件总数', fmtNum(t.plugins), 'green', ICONS.icBox),
    statCard('待审插件', fmtNum(t.pendingPlugins), 'amber', ICONS.icAlert),
    statCard('评价总数', fmtNum(t.reviews), 'cyan', ICONS.icStat),
    statCard('媒体素材', fmtNum(t.media), 'purple', ICONS.icBox),
    statCard('累计下载', fmtNum(t.downloads), 'blue', ICONS.icStat),
    statCard('社区帖子', fmtNum(t.posts), 'cyan', ICONS.icCheck),
    statCard('工单总数', fmtNum(t.tickets), 'amber', ICONS.icClock),
    statCard('积分总量', fmtNum(t.points), 'green', ICONS.icStat),
  );
  host.appendChild(stats);

  const trend = d.trend || [];
  const maxUsers = Math.max(1, ...trend.map((r) => Number(r.users || 0)));
  const maxPlugins = Math.max(1, ...trend.map((r) => Number(r.plugins || 0)));
  const maxPosts = Math.max(1, ...trend.map((r) => Number(r.posts || 0)));
  const chart = el('div', { class: 'ac-mod-chart' });
  for (const r of trend) {
    const stack = el('div', { class: 'ac-bar-stack' });
    stack.append(
      el('i', { class: 'ac-bar ac-bar-users', style: `height:${Math.round((Number(r.users || 0) / maxUsers) * 100)}%`, title: `${r.d} 注册用户 ${r.users}` }),
      el('i', { class: 'ac-bar ac-bar-plugins', style: `height:${Math.round((Number(r.plugins || 0) / maxPlugins) * 100)}%`, title: `${r.d} 插件投稿 ${r.plugins}` }),
      el('i', { class: 'ac-bar ac-bar-posts', style: `height:${Math.round((Number(r.posts || 0) / maxPosts) * 100)}%`, title: `${r.d} 社区帖子 ${r.posts}` }),
    );
    chart.appendChild(el('div', { class: 'ac-bar-col' }, stack, el('span', { class: 'ac-bar-day', text: String(r.d || '').slice(5) })));
  }
  const legend = el('div', { class: 'ac-mod-legend' },
    el('span', {}, el('i', { class: 'ac-bar-users' }), '注册用户'),
    el('span', {}, el('i', { class: 'ac-bar-plugins' }), '插件投稿'),
    el('span', {}, el('i', { class: 'ac-bar-posts' }), '社区帖子'),
  );
  host.appendChild(card(`近 ${d.days || analyticsDays} 天趋势`, `生成于 ${fmtTime(d.generatedAt)}`, chart, legend));

  const split = el('div', { class: 'ac-mod-split' });
  const roleLabels = { developer: '开发者', admin: '管理员', super_admin: '超级管理员', security_admin: '安全策略管理员' };
  const roleBox = el('div', { class: 'ac-mod-bars' });
  const roleRows = d.roles || [];
  const roleTotal = Math.max(1, roleRows.reduce((s, r) => s + Number(r.n || 0), 0));
  if (!roleRows.length) roleBox.appendChild(el('p', { class: 'pm-hint', text: '暂无用户数据' }));
  for (const r of roleRows) {
    roleBox.appendChild(
      el('div', { class: 'ac-mod-bar-row' },
        el('span', { class: 'ac-mod-bar-label', text: roleLabels[r.role] || r.role }),
        el('div', { class: 'ac-mod-bar-track' }, el('i', { style: `width:${Math.max(2, Math.round((Number(r.n || 0) / roleTotal) * 100))}%` })),
        el('span', { class: 'ac-mod-bar-val', text: fmtNum(r.n) }),
      ),
    );
  }
  split.appendChild(card('用户角色分布', `共 ${fmtNum(t.users)} 人`, roleBox));

  const actBox = el('div', { class: 'ac-mod-bars' });
  const actRows = d.actions || [];
  const actMax = Math.max(1, ...actRows.map((a) => Number(a.n || 0)));
  if (!actRows.length) actBox.appendChild(el('p', { class: 'pm-hint', text: '所选周期内暂无审计操作' }));
  for (const a of actRows) {
    actBox.appendChild(
      el('div', { class: 'ac-mod-bar-row' },
        el('span', { class: 'ac-mod-bar-label ac-mod-mono', text: a.action }),
        el('div', { class: 'ac-mod-bar-track' }, el('i', { style: `width:${Math.max(2, Math.round((Number(a.n || 0) / actMax) * 100))}%` })),
        el('span', { class: 'ac-mod-bar-val', text: fmtNum(a.n) }),
      ),
    );
  }
  split.appendChild(card('热门审计操作', `近 ${d.days || analyticsDays} 天 Top 10`, actBox));
  host.appendChild(split);

  const top = d.topPlugins || [];
  host.appendChild(
    card('热门插件 Top 8', '按下载量排序', dataTable([
      { label: '插件', render: (r) => textCell(r.name, r.slug) },
      { label: '下载量', render: (r) => fmtNum(r.downloads) },
      { label: '评分', render: (r) => `${Number(r.ratingAvg || 0).toFixed(2)}（${r.ratingCount} 人）` },
    ], top, { empty: '暂无插件数据' })),
  );

  const repHost = el('div', { class: 'ac-mod-saved' });
  host.appendChild(card('已保存报表', '保存常用指标与周期，便于团队复用与导出', repHost));
  mountCrud(repHost, {
    resource: 'reports', entityName: '报表', createLabel: '保存报表', labelKey: 'name',
    createPerm: 'analytics.report.create', updatePerm: 'analytics.report.create', deletePerm: 'analytics.report.create',
    fields: [
      { name: 'name', label: '报表名称', required: true, maxlength: 100, span2: true },
      { name: 'metric', label: '指标', type: 'select', value: 'overview', options: [
        { value: 'overview', label: '综合概览' }, { value: 'users', label: '用户增长' }, { value: 'plugins', label: '插件投稿' }, { value: 'community', label: '社区活跃' }, { value: 'audit', label: '审计操作' },
      ] },
      { name: 'range_days', label: '统计周期（天）', type: 'number', value: 14, min: 1, max: 90 },
    ],
    columns: [
      { label: '报表', render: (r) => textCell(r.name, r.created_by ? `创建人 ${r.created_by}` : '') },
      { label: '指标', render: (r) => badge(r.metric || 'overview', 'info') },
      { label: '周期', render: (r) => `近 ${r.range_days || 14} 天` },
      { label: '创建时间', render: (r) => fmtDate(r.created_at) },
    ],
  });
}

const MODULES = {
  community: {
    title: '社区管理', icon: ICONS.community, render: renderCommunity,
    perm: ['community.post.view', 'community.feed.view', 'community.stats.view', 'community.report.view', 'community.topic.manage', 'community.event.manage', 'community.creator.verify', 'community.work.review', 'community.draft.manage', 'community.poll.close', 'community.comment.batch.delete'],
  },
  content: {
    title: '文档与帮助', icon: ICONS.content, render: renderContent,
    perm: ['content.doc.view', 'content.help.view'],
  },
  game: {
    title: '积分与激励', icon: ICONS.game, render: renderGame,
    perm: ['game.point.view', 'game.task.view', 'game.shop.view', 'game.level.view', 'game.shop.stock.manage', 'game.point.bulk.adjust'],
  },
  notify: {
    title: '通知与私信', icon: ICONS.notify, render: renderNotify,
    perm: ['notify.inbox.view', 'notify.template.manage', 'notify.send', 'notify.broadcast', 'notify.stats.view', 'notify.message.draft.edit', 'notify.batch.delete', 'notify.template.preview'],
  },
  support: {
    title: '客服工单', icon: ICONS.support, render: renderSupport,
    perm: ['support.ticket.view', 'support.ticket.create', 'support.waiting.view'],
  },
  analytics: {
    title: '数据分析', icon: ICONS.analytics, render: renderAnalytics,
    perm: ['analytics.dashboard.view', 'analytics.report.view', 'analytics.metric.view', 'stats.overview', 'analytics.compare.view'],
  },
};

// 模块导航按钮的显隐必须每次按当前权限实时计算：
// admin.js 的 /auth/me 是异步返回的，脚本加载时 perms 还是空的，不能在闭包里缓存结果。
function syncModuleNav() {
  const hasAccess = can('admin.access');
  document.querySelectorAll('.ac-navitem[data-module="1"]').forEach((btn) => {
    const need = String(btn.dataset.perm || '').split(',').map((s) => s.trim()).filter(Boolean);
    btn.hidden = !hasAccess || (need.length > 0 && !canAny(need));
  });
}

function registerModules() {
  const ac = window.__vaimodAc;
  if (!ac) return false;
  const sideFoot = document.querySelector('.ac-side-foot');
  const adminApp = $('adminApp');
  if (!sideFoot || !adminApp) return false;
  // 模块入口必须与内置入口同处 .ac-nav 容器内，才能共享侧栏的边距与间距（否则左缩进不齐）
  const nav = document.querySelector('#acSide .ac-nav');
  for (const [name, mod] of Object.entries(MODULES)) {
    let btn = document.querySelector(`.ac-navitem[data-module="1"][data-nav="${name}"]`);
    if (!btn) {
      btn = el('button', { type: 'button', class: 'ac-navitem', dataset: { nav: name, module: '1' } });
      btn.setAttribute('data-perm', mod.perm.join(','));
      btn.innerHTML = mod.icon + `<span class="ac-navlabel">${mod.title}</span>`;
      btn.addEventListener('click', () => window.__vaimodAc.go(name));
      if (nav) nav.appendChild(btn);
      else sideFoot.parentNode.insertBefore(btn, sideFoot);
    }
  }
  for (const name of Object.keys(MODULES)) {
    if (!$('page-' + name)) adminApp.appendChild(el('section', { id: 'page-' + name, class: 'ac-page', hidden: true }));
  }
  ac.onPage = (name) => {
    const mod = MODULES[name];
    // 每次切页都实时校验 admin.access 与模块权限（无法在加载时缓存）
    if (!mod || !can('admin.access') || !canAny(mod.perm)) return;
    const sec = $('page-' + name);
    if (!sec) return;
    sec.dataset.rendered = '1';
    try {
      const out = mod.render(sec);
      if (out && typeof out.catch === 'function') {
        out.catch((err) => renderModuleError(sec, err));
      }
    } catch (err) {
      renderModuleError(sec, err);
    }
  };
  syncModuleNav();
  return true;
}

function renderModuleError(sec, err) {
  clear(sec);
  sec.dataset.rendered = '0';
  sec.appendChild(el('p', { class: 'pm-error', role: 'alert', text: '页面渲染失败：' + ((err && err.message) || err) }));
}

function startModules() {
  if (!registerModules()) {
    setTimeout(startModules, 60);
    return;
  }
  const ac = window.__vaimodAc;
  if (!ac) return;
  const tryRenderCurrent = () => {
    syncModuleNav();
    const cur = ac.currentPage && ac.currentPage();
    if (!cur || !MODULES[cur]) return;
    if (!can('admin.access') || !canAny(MODULES[cur].perm)) return;
    const sec = $('page-' + cur);
    if (sec && sec.dataset.rendered === '1') return;
    if (ac.ready) ac.reload();
  };
  if (ac.ready) tryRenderCurrent();
  const timer = setInterval(() => {
    syncModuleNav();
    if (!window.__vaimodAc || !window.__vaimodAc.ready) return;
    clearInterval(timer);
    tryRenderCurrent();
  }, 100);
  setTimeout(() => clearInterval(timer), 20000);
}

startModules();
