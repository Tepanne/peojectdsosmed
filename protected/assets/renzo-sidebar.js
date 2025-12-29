// renzo-sidebar.js
// v1.1 - Web Component + fallback renderer
// Exports:
//  - custom element <renzo-sidebar> (shadow DOM)
//  - window.renzoSidebarHTML (string) -> non-shadow markup
//  - window.renderRenzoSidebar(el) -> jika kamu ingin render ke elemen biasa

(function(){
  // --- ICONS (svg strings) ---
  const ICONS = {
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>',
    apps: '<svg viewBox="0 0 24 24"><path d="M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 10h6v-6h-6v6z"/></svg>',
    rocket: '<svg viewBox="0 0 24 24"><path d="M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7z"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.8 3.6 5.2 6.9 8.8 8.7l2-2c.3-.3.8-.4 1.2-.2 1.3.5 2.8.8 4.3.8.5 0 .9.4.9.9v3c0 .5-.4.9-.9.9C11.1 21 3 12.9 3 3.9 3 3.4 3.4 3 3.9 3h3c.5 0 .9.4.9.9 0 1.6.3 3 .8 4.3.2.4.1.9-.2 1.2l-2 2z"/></svg>',
    wallet: '<svg viewBox="0 0 24 24"><path d="M2 6h18v12H2z"/></svg>',
    history: '<svg viewBox="0 0 24 24"><path d="M13 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7V3zM12 7v6l5 3"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/></svg>',
    key: '<svg viewBox="0 0 24 24"><path d="M7 14a5 5 0 1 0-2.5 4.33L2 20l2 2 2-2 2 2 4-4"/></svg>',
  };

  function icon(name){
    return ICONS[name] || ICONS.home;
  }

  // --- helper escape ---
  function escapeHtml(str){
    return String(str||'').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  }

  // --- NON-SHADOW HTML (fallback) ---
  const nonShadowHTML = `
  <style>
    :root{--sidebar-bg:#7D54BB;--white:#fff}
    .rs-wrap{position:fixed;left:0;top:0;height:100vh;z-index:2147483000}
    .rs-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .2s}
    .rs-overlay.show{opacity:1;pointer-events:auto}
    .rs-sidebar{width:300px;height:100vh;transform:translateX(-100%);transition:transform .28s cubic-bezier(.2,.9,.2,1);background:var(--sidebar-bg);color:var(--white);box-shadow:2px 0 12px rgba(0,0,0,.18);padding:20px 16px;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;overflow:auto}
    .rs-sidebar.open{transform:translateX(0)}
    .rs-brand{text-align:center;margin-bottom:8px}
    .rs-brand img{width:calc(100% - 32px);max-height:160px;object-fit:contain;border-radius:6px;display:block;margin:-8px auto 12px;}
    .rs-section-title{padding-left:48px;font-weight:800;font-size:13px;color:#fff;margin:12px 0 4px;position:relative}
    .rs-menu{display:flex;flex-direction:column;gap:6px}
    .rs-menu a{position:relative;padding:10px 16px;padding-left:48px;display:block;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px}
    .rs-menu a:hover{background:rgba(255,255,255,0.06);transform:translateX(4px)}
    .rs-menu a.active{background:rgba(255,255,255,0.12)}
    .rs-menu a .ico{position:absolute;left:16px;top:50%;transform:translateY(-50%);width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center}
    @media (max-width:420px){ .rs-sidebar{width:260px} .rs-brand img{max-height:120px} }
  </style>

  <div class="rs-wrap" part="wrap" aria-hidden="true">
    <div class="rs-overlay" part="overlay" tabindex="-1"></div>
    <nav class="rs-sidebar" role="navigation" aria-label="Sidebar">
      <div class="rs-brand" part="brand">
        <img id="rs-logo" alt="Logo RENZO" src="">
      </div>

      <div class="rs-menu" role="menu" aria-label="menu">
        <a class="rs-item" href="/user" data-href="/user"><span class="ico">${icon('home')}</span><span class="label">Beranda</span></a>

        <div class="rs-section-title">${icon('apps')} LAYANAN</div>
        <div class="rs-section-title" style="pointer-events:none">${icon('rocket')} Suntik Sosmed</div>

        <a class="rs-item" href="/order-suntik-sosmed" data-href="/order-suntik-sosmed"><span class="ico">${icon('rocket')}</span> Order Suntik Sosmed</a>
        <a class="rs-item" href="/riwayat-suntik-sosmed" data-href="/riwayat-suntik-sosmed"><span class="ico">${icon('history')}</span> Riwayat Suntik Sosmed</a>
        <a class="rs-item" href="/panduan-suntik-sosmed" data-href="/panduan-suntik-sosmed"><span class="ico">${icon('book')}</span> Panduan Suntik Sosmed</a>

        <div class="rs-section-title">${icon('phone')} NOKOS</div>
        <a class="rs-item" href="/order-nokos" data-href="/order-nokos"><span class="ico">${icon('phone')}</span> Order Nokos</a>
        <a class="rs-item" href="/otp-nokos" data-href="/otp-nokos"><span class="ico">${icon('key')}</span> Otp Nokos</a>
        <a class="rs-item" href="/riwayat-nokos" data-href="/riwayat-nokos"><span class="ico">${icon('history')}</span> Riwayat Nokos</a>
        <a class="rs-item" href="/panduan-nokos" data-href="/panduan-nokos"><span class="ico">${icon('book')}</span> Panduan Nokos</a>

        <div class="rs-section-title">${icon('wallet')} SALDO & TRANSAKSI</div>
        <a class="rs-item" href="/deposit" data-href="/deposit"><span class="ico">${icon('wallet')}</span> DEPOSIT</a>
        <a class="rs-item" href="/riwayat-deposit" data-href="/riwayat-deposit"><span class="ico">${icon('history')}</span> RIWAYAT DEPOSIT</a>
      </div>
    </nav>
  </div>
  `;

  // Expose non-shadow HTML and simple renderer
  window.renzoSidebarHTML = nonShadowHTML;
  window.renderRenzoSidebar = function(targetEl){
    try {
      if (!targetEl || !targetEl.nodeType) return null;
      targetEl.innerHTML = nonShadowHTML;
      // attach minimal behavior: overlay click to close, hamburger toggling must be done from page
      const wrap = targetEl.querySelector('.rs-wrap');
      const overlay = targetEl.querySelector('.rs-overlay');
      const sidebar = targetEl.querySelector('.rs-sidebar');
      overlay.addEventListener('click', ()=> { sidebar.classList.remove('open'); overlay.classList.remove('show'); });
      // expose helper API on targetEl.__renzoSidebar
      targetEl.__renzoSidebar = {
        open(){ sidebar.classList.add('open'); overlay.classList.add('show'); },
        close(){ sidebar.classList.remove('open'); overlay.classList.remove('show'); },
        toggle(){ sidebar.classList.contains('open') ? this.close() : this.open(); },
        setLogo(url){ const img = targetEl.querySelector('#rs-logo'); if(!img) return; if(!url){ img.style.display='none'; img.removeAttribute('src'); } else { img.src = url; img.style.display=''; img.onerror = ()=> img.style.display='none'; } },
        setActive(href){ targetEl.querySelectorAll('.rs-item').forEach(a=> { const h=a.dataset.href||a.getAttribute('href')||''; a.classList.toggle('active', href && String(h).trim()!=='' && href.indexOf(h)===0); }) },
        setMenu(items){ /* optional: not implemented for non-shadow fallback */ }
      };
      return targetEl.__renzoSidebar;
    } catch(e){ console.error('renderRenzoSidebar error', e); return null; }
  };

  // --- SHADOW TEMPLATE for custom element ---
  const template = document.createElement('template');
  template.innerHTML = `
  <style>
    :host{all:initial;font-family:system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial;}
    .wrap { position: fixed; left: 0; top: 0; height: 100vh; z-index: 2147483000; }
    .sidebar { width: 300px; height: 100vh; transform: translateX(-100%); transition: transform .28s cubic-bezier(.2,.9,.2,1); background:#7D54BB; color:#fff; box-shadow:2px 0 12px rgba(0,0,0,.18); padding:20px 16px; box-sizing:border-box; display:flex; flex-direction:column; gap:6px; overflow:auto; }
    .sidebar.open { transform: translateX(0); }
    .brand { text-align:center; margin-bottom:8px; pointer-events:auto; }
    .brand img { width: calc(100% - 32px); max-height:160px; object-fit:contain; border-radius:6px; display:block; margin:-8px auto 12px;}
    .menu { display:flex; flex-direction:column; gap:6px; }
    .menu a { position:relative; padding:10px 16px; padding-left:48px; display:block; color:#fff; text-decoration:none; border-radius:8px; font-weight:600; font-size:13px; }
    .menu a:hover { background: rgba(255,255,255,0.06); transform: translateX(4px); }
    .menu a.active { background: rgba(255,255,255,0.12); }
    .menu a .ico { position:absolute; left:16px; top:50%; transform:translateY(-50%); width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; }
    .section-title { padding-left:48px; font-weight:800; font-size:13px; color:#fff; margin:12px 0 4px; position:relative; }
    .section-title .ico { position:absolute; left:16px; top:50%; transform:translateY(-50%); width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; }
    .overlay { position:fixed; inset:0; background:rgba(0,0,0,0.45); opacity:0; pointer-events:none; transition:opacity .2s; }
    .overlay.show { opacity:1; pointer-events:auto; }
    svg { width:20px;height:20px; fill:currentColor; }
    @media (max-width:420px){ .sidebar{ width:260px } .brand img{ max-height:120px } }
  </style>

  <div class="wrap" part="wrap" aria-hidden="true">
    <div class="overlay" part="overlay" tabindex="-1"></div>
    <nav class="sidebar" role="navigation" aria-label="Sidebar">
      <div class="brand" part="brand">
        <img id="logo" alt="Logo RENZO" src="">
      </div>

      <a class="menu-item" href="/user" data-href="/user">
        <span class="ico" aria-hidden="true">${icon('home')}</span> <span class="label">Beranda</span>
      </a>

      <div class="section-title"><span class="ico" aria-hidden="true">${icon('apps')}</span> LAYANAN</div>
      <div class="section-title inline" style="pointer-events:none"><span class="ico" aria-hidden="true">${icon('rocket')}</span> Suntik Sosmed</div>

      <a class="menu-item" href="/order-suntik-sosmed" data-href="/order-suntik-sosmed"><span class="ico" aria-hidden="true">${icon('rocket')}</span> <span class="label">Order Suntik Sosmed</span></a>
      <a class="menu-item" href="/riwayat-suntik-sosmed" data-href="/riwayat-suntik-sosmed"><span class="ico" aria-hidden="true">${icon('history')}</span> <span class="label">Riwayat Suntik Sosmed</span></a>
      <a class="menu-item" href="/panduan-suntik-sosmed" data-href="/panduan-suntik-sosmed"><span class="ico" aria-hidden="true">${icon('book')}</span> <span class="label">Panduan Suntik Sosmed</span></a>

      <div class="section-title"><span class="ico" aria-hidden="true">${icon('phone')}</span> NOKOS</div>
      <a class="menu-item" href="/order-nokos" data-href="/order-nokos"><span class="ico" aria-hidden="true">${icon('phone')}</span> <span class="label">Order Nokos</span></a>
      <a class="menu-item" href="/otp-nokos" data-href="/otp-nokos"><span class="ico" aria-hidden="true">${icon('key')}</span> <span class="label">Otp Nokos</span></a>
      <a class="menu-item" href="/riwayat-nokos" data-href="/riwayat-nokos"><span class="ico" aria-hidden="true">${icon('history')}</span> <span class="label">Riwayat Nokos</span></a>
      <a class="menu-item" href="/panduan-nokos" data-href="/panduan-nokos"><span class="ico" aria-hidden="true">${icon('book')}</span> <span class="label">Panduan Nokos</span></a>

      <div class="section-title"><span class="ico" aria-hidden="true">${icon('wallet')}</span> SALDO & TRANSAKSI</div>
      <a class="menu-item" href="/deposit" data-href="/deposit"><span class="ico" aria-hidden="true">${icon('wallet')}</span> <span class="label">DEPOSIT</span></a>
      <a class="menu-item" href="/riwayat-deposit" data-href="/riwayat-deposit"><span class="ico" aria-hidden="true">${icon('history')}</span> <span class="label">RIWAYAT DEPOSIT</span></a>

    </nav>
  </div>
  `;

  // --- Custom Element Definition ---
  class RenzoSidebar extends HTMLElement {
    constructor(){
      super();
      this._shadow = this.attachShadow({ mode: 'open' });
      this._shadow.appendChild(template.content.cloneNode(true));
      this._sidebar = this._shadow.querySelector('.sidebar');
      this._overlay = this._shadow.querySelector('.overlay');
      this._logo = this._shadow.getElementById('logo');
      this._menuItems = Array.from(this._shadow.querySelectorAll('.menu-item'));
      this._wrap = this._shadow.querySelector('.wrap');

      this._onOverlayClick = this._onOverlayClick.bind(this);
      this._menuClickHandler = this._menuClickHandler.bind(this);
      this._escapeHandler = (e)=> { if(e.key === 'Escape') this.close(); };
    }

    connectedCallback(){
      this._overlay.addEventListener('click', this._onOverlayClick);
      this._menuItems.forEach(i => i.addEventListener('click', this._menuClickHandler));
      document.addEventListener('keydown', this._escapeHandler);
      // if attribute open present, open
      if (this.hasAttribute('open')) this.open();
    }

    disconnectedCallback(){
      this._overlay.removeEventListener('click', this._onOverlayClick);
      this._menuItems.forEach(i => i.removeEventListener('click', this._menuClickHandler));
      document.removeEventListener('keydown', this._escapeHandler);
    }

    // API
    open(){ this._sidebar.classList.add('open'); this._overlay.classList.add('show'); this.setAttribute('open',''); }
    close(){ this._sidebar.classList.remove('open'); this._overlay.classList.remove('show'); this.removeAttribute('open'); }
    toggle(){ this._sidebar.classList.contains('open') ? this.close() : this.open(); }

    setLogo(url){
      if (!url){ this._logo.style.display='none'; this._logo.removeAttribute('src'); return; }
      this._logo.src = url; this._logo.style.display=''; this._logo.onerror = ()=> this._logo.style.display='none';
    }

    setActive(href){
      this._menuItems.forEach(i => {
        try {
          const h = i.dataset.href || i.getAttribute('href') || '';
          i.classList.toggle('active', href && String(h).trim()!=='' && href.indexOf(h) === 0);
        } catch(e){}
      });
    }

    setMenu(items = []){
      const menuContainer = this._shadow.querySelector('.menu') || (() => {
        const el = document.createElement('div'); el.className='menu'; this._sidebar.appendChild(el); return el;
      })();

      menuContainer.innerHTML = '';
      items.forEach(it => {
        const a = document.createElement('a');
        a.className = 'menu-item';
        a.href = it.href || '#';
        a.dataset.href = it.href || '#';
        a.innerHTML = `<span class="ico" aria-hidden="true">${icon(it.icon || 'home')}</span><span class="label">${escapeHtml(it.label||it.href||'Link')}</span>`;
        a.addEventListener('click', (e)=> { this._menuClickHandler(e); if (typeof it.onClick === 'function') it.onClick(e); });
        menuContainer.appendChild(a);
      });
      this._menuItems = Array.from(this._shadow.querySelectorAll('.menu-item'));
    }

    // internal handlers
    _onOverlayClick(){ this.close(); }
    _menuClickHandler(e){
      try {
        const anchor = e.currentTarget;
        const href = anchor && (anchor.dataset.href || anchor.getAttribute('href'));
        if (href && href.indexOf('#') !== 0 && window.innerWidth <= 900) this.close();
        // allow normal navigation
      } catch (err){}
    }
  }

  if (!customElements.get('renzo-sidebar')) {
    customElements.define('renzo-sidebar', RenzoSidebar);
  }

  // Also expose a convenience factory: render into a target element by id/element (non-shadow)
  // window.renderRenzoSidebar already provided above.

})();