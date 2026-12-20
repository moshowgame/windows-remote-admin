/* 全局脚本：Toast 监听 / HTMX 错误兜底（保持精简，后续批次按需追加） */
(function () {
  'use strict';

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---- CSP 加固（配合服务端下发的严格 CSP）----
  // 1) 关闭 htmx 的 eval 通道（hx-on / js: 前缀）：本项目未使用这些特性，
  //    一旦误用将直接抛错而不是静默执行（fail-closed）。
  if (window.htmx) window.htmx.config.allowEval = false;
  // 2) 事件委托替代内联 onclick：严格 CSP（无 unsafe-inline）会拦截内联事件属性。
  document.body.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-wra-dismiss]') : null;
    if (!btn) return;
    var card = btn.closest('.card');
    if (card) card.remove();
  });

  // 通用复制按钮：任务结果等动态区域用 data-wra-copy 携带文本，data-copied-msg / data-copy-failed-msg 携带提示文案
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }
  function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      try { legacyCopy(text); resolve(); } catch (err) { reject(err); }
    });
  }
  document.body.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-wra-copy]') : null;
    if (!btn) return;
    var text = btn.getAttribute('data-wra-copy') || '';
    copyToClipboard(text).then(function () {
      showToast(btn.getAttribute('data-copied-msg') || 'Copied', 'success');
    }, function () {
      showToast(btn.getAttribute('data-copy-failed-msg') || 'Copy failed', 'error');
    });
  });

  // 全局 Toast（基于 Tabler/Bootstrap 5 的样式，纯 DOM 实现）
  // 注意：tabler.min.js 是 IIFE 打包，不暴露 window.bootstrap（无 bootstrap.Toast 可用），
  // 因此直接加 .show 类展示并定时移除；关闭按钮手动移除元素
  function showToast(message, type) {
    var container = document.querySelector('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container position-fixed top-0 end-0 p-3';
      container.style.zIndex = '2000';
      document.body.appendChild(container);
    }
    var el = document.createElement('div');
    var cls = type === 'error' ? 'text-bg-danger'
      : type === 'warning' ? 'text-bg-warning'
      : type === 'info' ? 'text-bg-primary' : 'text-bg-success';
    el.className = 'toast show align-items-center border-0 ' + cls;
    el.setAttribute('role', 'alert');
    el.innerHTML = '<div class="d-flex"><div class="toast-body">' + escapeHtml(message) +
      '</div><button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="关闭"></button></div>';
    container.appendChild(el);
    var close = function () { el.remove(); };
    el.querySelector('.btn-close').addEventListener('click', close);
    setTimeout(close, 4500);
  }

  // 服务端 HX-Trigger: {"toast": {"message": "...", "type": "success"}} 触发
  // 含中文的消息由服务端加 enc: 前缀并 URL 编码（HTTP 头不允许非 ASCII）
  document.body.addEventListener('toast', function (e) {
    var d = e.detail || {};
    var msg = d.message || '操作完成';
    if (typeof msg === 'string' && msg.indexOf('enc:') === 0) {
      try { msg = decodeURIComponent(msg.slice(4)); } catch (err) { /* 保持原文 */ }
    }
    showToast(msg, d.type);
  });

  // HTMX 请求错误兜底（429 限流 / 403 CSRF / 5xx 等）
  // 页面内已自行处理并标记 wraHandled 的错误（如文件预览）不重复提示
  document.body.addEventListener('htmx:responseError', function (e) {
    if (e.detail && e.detail.wraHandled) return;
    var xhr = e.detail && e.detail.xhr;
    if (!xhr) return;
    var redirect = xhr.getResponseHeader('HX-Redirect');
    if (redirect) { window.location.href = redirect; return; }
    showToast(decodeURIComponent(xhr.getResponseHeader('X-WRA-Error') || '') || ('请求失败（HTTP ' + xhr.status + '）'), 'error');
  });

  // 只读账号兜底拦截：即使 UI 未隐藏（缓存页面/新入口），写路由请求在前端直接取消并提示
  var WRITE_ROUTES = /^\/(files\/(upload|open|extract|compress|mkdir|rename|delete)|console\/(execute|jobs)|console\/jobs\/[^/]+\/cancel|services\/(action|batch-action|register|uninstall)|tasks\/(action|xml|create)|editor\/save|settings\/quick-access|process\/kill|net\/kill|users\/(action|resetpwd)|dns\/(hosts|flush)|smb\/(share\/create|share\/remove|share\/access|session\/close|file\/close)|power\/(local|abort|remote)|firewall\/(rule|profile)|tpam\/(generate|revoke))$/;
  var WRA_ROLE = document.body.dataset.role || 'admin';
  document.body.addEventListener('htmx:beforeRequest', function (e) {
    if (WRA_ROLE !== 'readonly') return;
    var path = (e.detail && e.detail.pathInfo && e.detail.pathInfo.requestPath) || '';
    if (WRITE_ROUTES.test(path)) {
      e.preventDefault();
      showToast('只读账号无权执行此操作', 'warning');
    }
  });

  // 请求进行中禁用相关提交按钮（防重复提交；仅覆盖当前元素/所属表单）
  // 注意：必须先于进度条监听注册，防止重复请求被取消时进度计数泄漏
  document.body.addEventListener('htmx:beforeRequest', function (e) {
    var elt = e.detail && e.detail.elt;
    if (!elt) return;
    var scope = elt.tagName === 'FORM' ? elt : (elt.closest ? elt.closest('form') : null);
    var root = scope || elt;
    // 请求已被上游取消（如只读账号被前端守卫拦截）时不再锁定按钮：
    // htmx 在事件被 preventDefault 后直接 return，不会触发 htmx:afterRequest，
    // 下面的清理逻辑也就永远不会执行 → 按钮与 dataset.busy 永久卡死。
    if (e.defaultPrevented) return;
    if (root.dataset && root.dataset.busy === '1') { e.preventDefault(); return; }
    root.dataset.busy = '1';
    root.querySelectorAll('button[type=submit]').forEach(function (b) { b.disabled = true; });
  });
  document.body.addEventListener('htmx:afterRequest', function (e) {
    var elt = e.detail && e.detail.elt;
    if (!elt) return;
    var scope = elt.tagName === 'FORM' ? elt : (elt.closest ? elt.closest('form') : null);
    var root = scope || elt;
    delete root.dataset.busy;
    root.querySelectorAll('button[type=submit]').forEach(function (b) { b.disabled = false; });
  });

  // 全局请求进度条（上传等真实进度由各页面自行处理，此处为整体活跃请求指示）
  var progressEl = null;
  var pendingCount = 0;
  function progressTick(delta) {
    pendingCount = Math.max(0, pendingCount + delta);
    if (!progressEl) {
      progressEl = document.createElement('div');
      progressEl.id = 'wra-progress';
      document.body.appendChild(progressEl);
    }
    if (pendingCount > 0) {
      progressEl.style.opacity = '1';
      progressEl.style.width = pendingCount > 1 ? '90%' : '40%';
    } else {
      progressEl.style.width = '100%';
      progressEl.style.opacity = '0';
      setTimeout(function () { if (progressEl) progressEl.style.width = '0'; }, 300);
    }
  }
  // 被防重逻辑取消的请求不计数（defaultPrevented），避免进度条永久卡住
  document.body.addEventListener('htmx:beforeRequest', function (e) {
    if (e.defaultPrevented) return;
    progressTick(1);
  });
  document.body.addEventListener('htmx:afterRequest', function () { progressTick(-1); });

  // 局部刷新加载指示：目标区域压暗 + 顶部流光（仅作用于表格/列表刷新区域）
  // 被防重逻辑取消的请求（defaultPrevented）不会发出，afterRequest 不触发，必须跳过
  var LOADING_REGION_RE = /-(table|list)-region$/;
  document.body.addEventListener('htmx:beforeRequest', function (e) {
    if (e.defaultPrevented) return;
    var t = e.detail && e.detail.target;
    if (t && t.id && LOADING_REGION_RE.test(t.id)) t.classList.add('wra-loading');
  });
  document.body.addEventListener('htmx:afterRequest', function (e) {
    var t = e.detail && e.detail.target;
    if (t && t.classList) t.classList.remove('wra-loading');
  });

  // 亮/暗主题切换已迁移到 Alpine store（$store.theme.toggle），见文件末尾 alpine:init 注册

  // 下拉菜单防裁剪 / 防遮挡：
  // 1) 菜单在 .table-responsive 等滚动容器内会被裁剪
  // 2) 菜单可能落在吸顶顶栏（header.navbar，sticky + z-index）下方被盖住
  // 方案：shown 时若被裁剪或被顶栏遮挡，则改为 position:fixed 钉在视口坐标；
  //       滚动时**重新定位**（跟随所属行），按钮滚出视口才收起 —— 避免「菜单一打开就消失」
  function isClippedByAncestor(menu) {
    var r = menu.getBoundingClientRect();
    var el = menu.parentElement;
    while (el && el !== document.body) {
      var st = getComputedStyle(el);
      if (/(auto|scroll|hidden|clip)/.test(st.overflowY + st.overflowX)) {
        var c = el.getBoundingClientRect();
        if (r.bottom > c.bottom + 1 || r.top < c.top - 1 || r.right > c.right + 1 || r.left < c.left - 1) return true;
      }
      el = el.parentElement;
    }
    return false;
  }
  // 顶栏当前吸附在视口顶部时返回其底边（否则返回 0，无需避让）
  function stickyHeaderBottom() {
    var hdr = document.querySelector('header.navbar');
    if (!hdr) return 0;
    var st = getComputedStyle(hdr);
    if (st.position !== 'sticky' && st.position !== 'fixed') return 0;
    var r = hdr.getBoundingClientRect();
    return (r.top <= 0 && r.bottom > 0) ? r.bottom : 0;
  }
  var CLIP_PROPS = ['position', 'inset', 'transform', 'margin', 'top', 'left', 'max-height', 'overflow-y'];
  var pinned = null; // { menu, toggle }

  // 用 !important 写入：Bootstrap/Popper 会在滚动/resize 时重写这些内联属性，普通赋值会被它覆盖
  function pin(menu, prop, val) { menu.style.setProperty(prop, val, 'important'); }

  function placeMenu(menu, toggle) {
    var r = menu.getBoundingClientRect();
    var tr = toggle.getBoundingClientRect();
    var minTop = stickyHeaderBottom() + 4; // 菜单不得压在吸顶顶栏之下
    var vh = window.innerHeight, vw = document.documentElement.clientWidth;
    var h = r.height, w = r.width;
    var top = tr.bottom + 2;
    if (top + h > vh - 4) top = Math.max(minTop, tr.top - h - 2); // 向下放不下 → 向上翻
    if (h > vh - minTop - 8) h = vh - minTop - 8;                 // 菜单比可用区还高：收口 + 内部滚动
    if (top + h > vh - 4) top = Math.max(minTop, vh - 4 - h);
    if (top < minTop) top = minTop;
    var left = /dropdown-menu-end/.test(menu.className) ? tr.right - w : tr.left; // 对齐方式保持 end/start
    if (left < 4) left = 4;
    if (left + w > vw - 4) left = vw - 4 - w;
    pin(menu, 'position', 'fixed');
    pin(menu, 'inset', 'auto');
    pin(menu, 'transform', 'none');
    pin(menu, 'margin', '0');
    pin(menu, 'top', Math.round(top) + 'px');
    pin(menu, 'left', Math.round(left) + 'px');
    pin(menu, 'max-height', Math.round(h) + 'px');
    pin(menu, 'overflow-y', 'auto');
  }

  var rafPending = false;
  function onPinnedScroll() {
    if (!pinned || rafPending) return;
    rafPending = true;
    window.requestAnimationFrame(function () {
      rafPending = false;
      if (!pinned) return;
      var tr = pinned.toggle.getBoundingClientRect();
      // 所属按钮已滚出视口 → 收起；否则跟随重定位
      if (tr.bottom < 0 || tr.top > window.innerHeight) {
        if (window.bootstrap && bootstrap.Dropdown) {
          var inst = bootstrap.Dropdown.getInstance(pinned.toggle);
          if (inst) inst.hide();
        }
        return;
      }
      placeMenu(pinned.menu, pinned.toggle);
    });
  }

  document.addEventListener('shown.bs.dropdown', function (e) {
    var group = e.target.closest && e.target.closest('.dropdown, .btn-group, .dropup, .dropstart, .dropend');
    var menu = group && group.querySelector('.dropdown-menu.show');
    if (!menu) return;
    var toggle = group.querySelector('[data-bs-toggle="dropdown"]');
    if (!toggle) return;
    // 一律由本模块按视口坐标定位：Bootstrap/Popper 在表格等复杂容器内算出的偏移经常错位
    // （实测行菜单被 translate 到按钮左下方数百像素外，且被容器 clip 裁掉）
    pinned = { menu: menu, toggle: toggle };
    placeMenu(menu, toggle);
    window.addEventListener('scroll', onPinnedScroll, true);
  });
  document.addEventListener('hidden.bs.dropdown', function (e) {
    var group = e.target.closest && e.target.closest('.dropdown, .btn-group, .dropup, .dropstart, .dropend');
    var menu = group && group.querySelector('.dropdown-menu');
    if (menu) CLIP_PROPS.forEach(function (k) { menu.style.removeProperty(k); }); // 连同 !important 一并清除
    if (pinned) {
      window.removeEventListener('scroll', onPinnedScroll, true);
      pinned = null;
    }
  });

  // 顶栏高度写入 CSS 变量：供 sticky 表头（top）与下拉避让使用
  function syncTopbarH() {
    var hdr = document.querySelector('header.navbar');
    if (!hdr) return;
    var h = Math.round(hdr.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty('--wra-topbar-h', h + 'px');
  }
  window.addEventListener('resize', syncTopbarH);
  syncTopbarH();

  // ---- Alpine.js 注册（app.js 先于 alpine.min.js 加载，alpine:init 时机可用）----
  // 主题 store：切换 data-bs-theme + 持久化到 localStorage（与 layout-top 的早期初始化脚本一致）
  // 菜单搜索组件：按标题文本即时过滤侧边栏导航项
  document.addEventListener('alpine:init', function () {
    if (!window.Alpine) return;
    window.Alpine.store('theme', {
      dark: document.documentElement.getAttribute('data-bs-theme') === 'dark',
      toggle: function () {
        this.dark = !this.dark;
        var next = this.dark ? 'dark' : 'light';
        document.documentElement.setAttribute('data-bs-theme', next);
        try { localStorage.setItem('wra_theme', next); } catch (err) { /* 忽略 */ }
      },
    });

    window.Alpine.data('navFilter', function () {
      return {
        q: '',
        apply: function () {
          var kw = this.q.trim().toLowerCase();
          // 分组过滤：组内条目逐个匹配；整组都不匹配时连组标题一起隐藏
          document.querySelectorAll('#sidebar-menu [data-nav-group]').forEach(function (group) {
            var visible = 0;
            group.querySelectorAll('.nav-item').forEach(function (li) {
              var show = !kw || (li.textContent || '').toLowerCase().indexOf(kw) !== -1;
              li.classList.toggle('d-none', !show);
              if (show) visible++;
            });
            group.classList.toggle('d-none', !!kw && visible === 0);
          });
          // 组外条目（如语言切换）
          document.querySelectorAll('#sidebar-menu .navbar-nav > li.nav-item').forEach(function (li) {
            if (li.closest('[data-nav-group]')) return;
            var show = !kw || (li.textContent || '').toLowerCase().indexOf(kw) !== -1;
            li.classList.toggle('d-none', !show);
          });
        },
      };
    });
  });

  // 模态焦点陷阱：所有自管模态（预览、重命名、批量删除、上传冲突等）共用
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var modal = document.querySelector('.modal.show');
    if (!modal) return;
    var nodes = modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    var focusable = Array.prototype.filter.call(nodes, function (el) {
      return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && !el.closest('[x-cloak]');
    });
    var active = document.activeElement;
    if (!focusable.length) { e.preventDefault(); if (modal.focus) modal.focus(); return; }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (active === modal || !modal.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  });

  window.WRA = { showToast: showToast, escapeHtml: escapeHtml, copyToClipboard: copyToClipboard };
})();
