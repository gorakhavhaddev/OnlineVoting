(function () {
  function ensureToastContainer() {
    let el = document.getElementById('toastContainer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toastContainer';
      el.className = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  window.showToast = function (message, type = 'info') {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  };

  window.escapeHtml = function (str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  window.formatDateTime = function (value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  };

  window.copyText = async function (text, successMsg = 'Copied to clipboard!') {
    try {
      await navigator.clipboard.writeText(text);
      window.showToast(successMsg, 'success');
      return true;
    } catch {
      window.showToast('Copy failed — please copy manually.', 'error');
      return false;
    }
  };

  window.initNavbar = function () {
    const toggle = document.querySelector('.nav-toggle');
    const nav = document.querySelector('nav.site-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', () => {
        nav.classList.toggle('open');
      });
    }
  };

  window.initAiAssistant = function () {
    if (document.getElementById('aiAssistantFab')) return;

    const fab = document.createElement('button');
    fab.id = 'aiAssistantFab';
    fab.type = 'button';
    fab.className = 'ai-fab';
    fab.innerHTML = '🤖 AI Assistant';

    const drawer = document.createElement('div');
    drawer.id = 'aiAssistantDrawer';
    drawer.className = 'ai-drawer';
    drawer.innerHTML = `
      <div class="ai-drawer-header">
        <div>
          <strong style="font-size:0.95rem; color:#ecfeff;">🤖 AI Voting Assistant</strong>
          <div style="font-size:0.73rem; color:var(--text-secondary);">Developed by Gorakh Avhad</div>
        </div>
        <button type="button" id="aiCloseBtn" class="btn btn-secondary btn-sm" style="padding:0.25rem 0.6rem;">✕</button>
      </div>
      <div id="aiMessages" class="ai-drawer-messages">
        <div class="ai-msg bot">Hi! Ask me how to create an election, cast a ballot, verify your RCP- receipt, or check any 6-character election code.</div>
      </div>
      <div class="ai-quick-chips">
        <button type="button" class="ai-chip" data-q="How do I vote?">How to vote?</button>
        <button type="button" class="ai-chip" data-q="How do vote receipts work?">Verify receipt</button>
        <button type="button" class="ai-chip" data-q="What AI features are included?">AI features</button>
        <button type="button" class="ai-chip" data-q="Who developed this app?">Developer</button>
      </div>
      <form id="aiChatForm" class="ai-drawer-form">
        <input type="text" id="aiChatInput" placeholder="Ask anything or enter a 6-char code..." required>
        <button type="submit" class="btn btn-primary btn-sm">Send</button>
      </form>
    `;

    document.body.appendChild(fab);
    document.body.appendChild(drawer);

    const messagesEl = drawer.querySelector('#aiMessages');
    const inputEl = drawer.querySelector('#aiChatInput');

    fab.addEventListener('click', () => {
      drawer.classList.toggle('open');
      if (drawer.classList.contains('open')) inputEl.focus();
    });

    drawer.querySelector('#aiCloseBtn').addEventListener('click', () => {
      drawer.classList.remove('open');
    });

    async function sendQuery(text) {
      const userMsg = document.createElement('div');
      userMsg.className = 'ai-msg user';
      userMsg.textContent = text;
      messagesEl.appendChild(userMsg);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      const botMsg = document.createElement('div');
      botMsg.className = 'ai-msg bot';
      botMsg.textContent = 'Thinking...';
      messagesEl.appendChild(botMsg);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      const urlCode = new URLSearchParams(window.location.search).get('code') || '';
      const inputCodeEl = document.getElementById('electionCode') || document.getElementById('code');
      const contextCode = urlCode || (inputCodeEl ? inputCodeEl.value : '');

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, contextCode })
        });
        const data = await res.json();
        botMsg.textContent = data.reply || 'Sorry, I could not generate a response.';
      } catch {
        botMsg.textContent = 'Unable to reach the AI assistant right now.';
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    drawer.querySelectorAll('.ai-chip').forEach((chip) => {
      chip.addEventListener('click', () => sendQuery(chip.dataset.q));
    });

    drawer.querySelector('#aiChatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = inputEl.value.trim();
      if (!q) return;
      inputEl.value = '';
      sendQuery(q);
    });
  };

  document.addEventListener('DOMContentLoaded', () => {
    window.initNavbar();
    window.initAiAssistant();
  });
})();
