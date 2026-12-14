/**
 * 注入到页面主世界（main world）的小脚本。
 * content script 在 isolated world 里拿不到 Vue 实例上的属性，
 * 只能靠这个脚本去读 Vue 结构并调用播放器。
 *
 * MoeKoe 1.7.3 / Vue 3.5：app._instance 是 null，拿不到 setupState.playerControl 了。
 * 改成从 #app._vnode 遍历组件树，找到 exposed 里有 addPlaylistToQueue 的 PlayerControl。
 */
(function () {
  if (window.__AI_PLAYLIST_INJECT__) return;
  window.__AI_PLAYLIST_INJECT__ = true;

  /** 从 Vue 结构里找 playerControl（1.7.3 走 vnode 树，旧版走 setupState） */
  function findPlayer() {
    const el = document.querySelector('#app');
    if (!el) return null;
    const app = el.__vue_app__;

    // 1) 旧版路径：app._instance.setupState.playerControl
    if (app) {
      const st = app._instance && app._instance.setupState;
      if (st) {
        try {
          const pc = st.playerControl;
          if (pc && typeof pc.addPlaylistToQueue === 'function') return pc;
          if (pc && pc.value && typeof pc.value.addPlaylistToQueue === 'function') return pc.value;
        } catch (e) { /* 忽略 */ }
        for (const k of Object.keys(st)) {
          try {
            const v = st[k];
            if (v && typeof v === 'object' && typeof v.addPlaylistToQueue === 'function') return v;
            if (v && v.value && typeof v.value.addPlaylistToQueue === 'function') return v.value;
          } catch (e) { /* 跳过 */ }
        }
      }
    }

    // 2) 新版路径：从 #app._vnode 遍历组件树，找 exposed.addPlaylistToQueue
    let found = null;
    const seen = new Set();
    const walk = (v, depth) => {
      if (!v || depth > 80 || seen.has(v) || found) return;
      seen.add(v);
      try {
        const comp = v.component;
        if (comp) {
          const ex = comp.exposed;
          if (ex && typeof ex.addPlaylistToQueue === 'function') { found = ex; return; }
          const st = comp.setupState;
          if (st) {
            for (const k of Object.keys(st)) {
              try {
                const x = st[k];
                if (x && x.value && typeof x.value.addPlaylistToQueue === 'function') { found = x.value; return; }
                if (x && typeof x.addPlaylistToQueue === 'function') { found = x; return; }
              } catch (e) { /* 跳过 */ }
            }
          }
        }
        if (Array.isArray(v.children)) for (const c of v.children) walk(c, depth + 1);
        if (v.component && v.component.subTree) walk(v.component.subTree, depth + 1);
      } catch (e) { /* 跳过不可访问的 */ }
    };
    walk(el._vnode, 0);
    return found;
  }

  window.addEventListener('message', (event) => {
    if (!event || !event.data) return;
    const d = event.data;
    if (d.type === 'AI_PLAYLIST_PLAY') {
      const songs = Array.isArray(d.songs) ? d.songs : [];
      if (!songs.length) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'list', error: '歌单是空的' }, '*');
        return;
      }
      const player = findPlayer();
      if (!player) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'list', error: '找不到播放器（可能页面版本变了）' }, '*');
        return;
      }
      try {
        // addPlaylistToQueue 会清空当前队列再整批加入并开始播放
        Promise.resolve(player.addPlaylistToQueue(songs))
          .then(() => window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: true, mode: 'list', count: songs.length }, '*'))
          .catch((e) => window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'list', error: String(e && e.message || e) }, '*'));
      } catch (e) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'list', error: String(e && e.message || e) }, '*');
      }
      return;
    }

    if (d.type === 'AI_PLAYLIST_PLAY_ONE') {
      const song = d.song || {};
      if (!song.hash) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'single', error: '这首歌缺少 hash' }, '*');
        return;
      }
      const player = findPlayer();
      if (!player) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'single', error: '找不到播放器（可能页面版本变了）' }, '*');
        return;
      }
      try {
        // 1.7.3 的签名：addSongToQueue(hash, name, img, author)
        Promise.resolve(player.addSongToQueue(song.hash, song.name, song.cover, song.author))
          .then(() => window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: true, mode: 'single', name: song.name }, '*'))
          .catch((e) => window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'single', error: String(e && e.message || e) }, '*'));
      } catch (e) {
        window.postMessage({ type: 'AI_PLAYLIST_RESULT', ok: false, mode: 'single', error: String(e && e.message || e) }, '*');
      }
    }
  });
})();
