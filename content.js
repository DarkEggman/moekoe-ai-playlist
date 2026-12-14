/**
 * AI 临时歌单 — content script
 * 在 MoeKoe 页面右下角加一个悬浮面板：输入要求 → 生成歌单 → 一键播放。
 */
(function () {
  if (window.__AI_PLAYLIST_UI__) return;
  window.__AI_PLAYLIST_UI__ = true;

  // 把 inject.js 注入主世界（isolated world 拿不到 __vue_app__）
  try {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('inject.js');
    s.onload = () => s.remove();
    document.documentElement.appendChild(s);
  } catch (e) { /* 忽略 */ }

  const DEFAULT_CFG = { apiBase: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' };
  let config = { ...DEFAULT_CFG };
  let songs = [];
  let generating = false;

  /* ---------------- 配置 ---------------- */
  try {
    chrome.storage.local.get('aiPlaylistConfig', (r) => {
      if (r && r.aiPlaylistConfig) config = { ...DEFAULT_CFG, ...r.aiPlaylistConfig };
      if (el.apiBase.value === '' ) el.apiBase.value = config.apiBase || '';
      if (el.apiKey.value === '') el.apiKey.value = config.apiKey || '';
      if (el.model.value === '') el.model.value = config.model || '';
    });
  } catch (e) { /* 忽略 */ }

  // 向 background 要版本号：用来确认加载的是不是最新代码
  try {
    chrome.runtime.sendMessage({ type: 'ping' }, (res) => {
      if (res && res.version) el.ver.textContent = '· ' + res.version;
    });
  } catch (e) { /* 忽略 */ }

  /* ---------------- UI ---------------- */
  const root = document.createElement('div');
  root.id = 'ai-pl-root';
  root.innerHTML = `
    <button id="ai-pl-fab" title="AI 临时歌单">✦</button>
    <div id="ai-pl-panel" hidden>
      <div id="ai-pl-head">
        <span>AI 临时歌单 <small id="ai-pl-ver"></small></span>
        <button id="ai-pl-gear" title="设置">⚙</button>
        <button id="ai-pl-close" title="关闭">×</button>
      </div>
      <div id="ai-pl-settings" hidden>
        <label>API Base</label>
        <input id="ai-pl-base" placeholder="https://api.openai.com/v1">
        <label>API Key</label>
        <input id="ai-pl-key" type="password" placeholder="sk-...">
        <label>Model</label>
        <input id="ai-pl-model" placeholder="gpt-4o-mini">
        <button id="ai-pl-save">保存设置</button>
      </div>
      <div id="ai-pl-main">
        <textarea id="ai-pl-prompt" rows="2" placeholder="比如：来点适合下雨天听的粤语慢歌，要老一点的"></textarea>
        <button id="ai-pl-go">生成歌单</button>
        <div id="ai-pl-status"></div>
        <div id="ai-pl-list"></div>
        <button id="ai-pl-play" hidden>▶ 播放这些歌</button>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const el = {
    fab: root.querySelector('#ai-pl-fab'),
    panel: root.querySelector('#ai-pl-panel'),
    ver: root.querySelector('#ai-pl-ver'),
    gear: root.querySelector('#ai-pl-gear'),
    close: root.querySelector('#ai-pl-close'),
    settings: root.querySelector('#ai-pl-settings'),
    main: root.querySelector('#ai-pl-main'),
    apiBase: root.querySelector('#ai-pl-base'),
    apiKey: root.querySelector('#ai-pl-key'),
    model: root.querySelector('#ai-pl-model'),
    save: root.querySelector('#ai-pl-save'),
    prompt: root.querySelector('#ai-pl-prompt'),
    go: root.querySelector('#ai-pl-go'),
    status: root.querySelector('#ai-pl-status'),
    list: root.querySelector('#ai-pl-list'),
    play: root.querySelector('#ai-pl-play'),
  };

  function setStatus(text, isErr) {
    el.status.textContent = text || '';
    el.status.className = isErr ? 'err' : '';
  }

  el.fab.addEventListener('click', () => {
    el.panel.hidden = !el.panel.hidden;
    root.classList.toggle('ai-pl-open', !el.panel.hidden);
    if (!el.panel.hidden) el.prompt.focus();
  });
  el.close.addEventListener('click', () => {
    el.panel.hidden = true;
    root.classList.remove('ai-pl-open');
  });
  el.gear.addEventListener('click', () => {
    el.settings.hidden = !el.settings.hidden;
    el.main.hidden = !el.settings.hidden;
  });
  el.save.addEventListener('click', () => {
    const apiBase = el.apiBase.value.trim() || DEFAULT_CFG.apiBase;
    try {
      const u = new URL(apiBase);
      const isLocal = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !isLocal) throw new Error('bad');
    } catch {
      setStatus('API Base 需要是 https:// 地址（本机服务可用 http://127.0.0.1 或 http://localhost）', true);
      return;
    }
    config = {
      apiBase,
      apiKey: el.apiKey.value.trim(),
      model: el.model.value.trim() || DEFAULT_CFG.model,
    };
    chrome.storage.local.set({ aiPlaylistConfig: config }, () => {
      el.settings.hidden = true;
      el.main.hidden = false;
      setStatus('设置已保存');
    });
  });

  /* ---------------- 生成 ---------------- */
  el.go.addEventListener('click', () => {
    if (generating) return;
    const prompt = el.prompt.value.trim();
    if (!prompt) { setStatus('先写点要求', true); return; }

    generating = true;
    el.go.disabled = true;
    setStatus('AI 正在想…');
    songs = [];
    el.list.innerHTML = '';
    el.play.hidden = true;

    chrome.runtime.sendMessage({ type: 'ai-generate', prompt, config }, (res) => {
      generating = false;
      el.go.disabled = false;
      if (chrome.runtime.lastError) { setStatus('插件通信失败: ' + chrome.runtime.lastError.message, true); return; }
      if (!res || !res.ok) { setStatus('失败：' + (res && res.error || '未知错误'), true); return; }

      songs = res.songs || [];
      const names = (res.artists || []).join(' / ');
      if (!songs.length) {
        if (res.apiReachable === false) {
          setStatus('本地搜索接口没有响应：请确认 MoeKoe 内置 API（6520）或「推荐增强代理」（6530）已启动', true);
        } else {
          setStatus(`AI 给了 ${res.total ?? 0} 个候选${names ? '（' + names + '）' : ''}，但一首歌都没搜到`, true);
        }
        return;
      }

      renderList();
      el.play.hidden = false;
      setStatus(`按「${names}」找到 ${songs.length} 首${res.plan?.lang ? ' · ' + res.plan.lang : ''}`);
    });
  });

  function renderList() {
    el.list.innerHTML = '';
    songs.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'ai-pl-row';
      row.title = '点击播放这一首';
      const idx = document.createElement('span');
      idx.className = 'ai-pl-idx';
      idx.textContent = String(i + 1);
      const name = document.createElement('span');
      name.className = 'ai-pl-name';
      name.textContent = s.name;
      const author = document.createElement('span');
      author.className = 'ai-pl-author';
      author.textContent = s.author;
      row.append(idx, name, author);
      row.addEventListener('click', () => {
        setStatus('正在播放：' + s.name);
        window.postMessage({ type: 'AI_PLAYLIST_PLAY_ONE', song: s }, '*');
      });
      el.list.appendChild(row);
    });
  }

  /* ---------------- 播放 ---------------- */
  el.play.addEventListener('click', () => {
    if (!songs.length) return;
    setStatus('正在加入播放队列…');
    // 通过 postMessage 交给主世界的 inject.js
    window.postMessage({ type: 'AI_PLAYLIST_PLAY', songs }, '*');
  });

  window.addEventListener('message', (e) => {
    if (!e || !e.data || e.data.type !== 'AI_PLAYLIST_RESULT') return;
    if (e.data.mode === 'single') {
      if (e.data.ok) setStatus(`正在播放：${e.data.name || ''}`);
      else setStatus('播放失败：' + (e.data.error || '未知'), true);
    } else if (e.data.ok) {
      setStatus(`已加入队列，开始播放（${e.data.count} 首）`);
    } else {
      setStatus('播放失败：' + (e.data.error || '未知'), true);
    }
  });
})();
