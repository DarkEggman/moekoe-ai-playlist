/**
 * AI 临时歌单 — background service worker (v4-artists)
 *
 * 流程：
 *   用户一句话 → AI 理解成「歌手名单」（必要时带具体歌曲）
 *   → 按歌手搜酷狗（搜索结果几乎全是该歌手，带 language 字段）
 *   → 按语言过滤 → 拼成歌单
 *
 * 不再用泛化关键词直接搜歌（"欧美摇滚"会把许巍、黑豹一起搜出来）。
 */

// MoeKoe 本地 API 端口候选：
// 6530 = 装了「推荐增强代理」时的转发端口（优先走它）
// 6520 = MoeKoe 1.7.3 起的内置 API；6521 = 旧版 app_win 的内置 API（已弃用，仅兜底）
const API_PORTS = [6530, 6520, 6521];
const BG_VERSION = 'v4.2-artists';

const SYSTEM_PROMPT = `你是 MoeKoe 音乐客户端的歌单助手。用户用中文描述他想要的歌单
（例如“来点欧美摇滚”、“适合下雨天的粤语慢歌”、“来点术曲”、“跑操时听的电音”）。

请把用户的要求理解成一份「挑歌清单」，只返回 JSON：

{
  "artists": ["符合要求的代表歌手/组合，6~10 个"],
  "songs": [{"title": "歌名", "artist": "歌手"}],
  "lang": "用户要求的语言，如 英语/粤语/日语/国语；没要求就空字符串"
}

规则：
1. artists 必须贴合用户说的风格/年代/语言/场景，宁缺毋滥，不要塞不相关的知名歌手
2. 用户说“欧美”就只给欧美歌手（Bon Jovi、Nirvana、Green Day 这种），说“粤语”就只给粤语歌手
3. 用最知名的名字，多个歌手名字之间不要重复
4. songs 只在用户点名了具体歌名时才填（比如“来几首周杰伦的晴天”），否则返回空数组 []
5. 只返回 JSON，不要解释`;

/** AI 调用 */
async function chat(prompt, config, temperature) {
  const base = String(config.apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const key = String(config.apiKey || '').trim();
  if (!key) throw new Error('还没配置 API Key（点右上角齿轮）');

  // 权限只给了 https 和本机回环，别让保存的旧地址/手填地址悄悄失败
  let apiUrl;
  try {
    const u = new URL(base);
    const isLocal = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !isLocal) throw new Error('bad');
    apiUrl = new URL('chat/completions', base.replace(/\/?$/, '/'));
  } catch {
    throw new Error('API Base 需要是 https:// 地址（本机服务可用 http://127.0.0.1 或 http://localhost）：' + base);
  }

  let res;
  try {
    res = await fetch(apiUrl.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: config.model || 'gpt-4o-mini',
        temperature,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new Error('AI 接口超过 45 秒没有响应，请稍后再试');
    throw new Error('连不上 AI 接口（检查 API Base / 网络）：' + String(e?.message || e));
  }

  const text = await res.text();
  if (!res.ok) throw new Error(`AI 接口 ${res.status}: ${text.slice(0, 200)}`);

  let json;
  try { json = JSON.parse(text); } catch { throw new Error('AI 返回的不是 JSON: ' + text.slice(0, 120)); }
  const content = json?.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 返回里没有 content');
  return content;
}

/** 解析成 {artists:[], songs:[{title,artist}], lang:''} */
function parsePlan(text) {
  let s = String(text || '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];

  let obj = null;
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { obj = JSON.parse(s.slice(start, end + 1)); } catch { /* 再试数组 */ }
  }
  if (!obj) {
    const a = s.indexOf('[');
    const b = s.lastIndexOf(']');
    if (a !== -1 && b > a) {
      try { obj = { artists: JSON.parse(s.slice(a, b + 1)) }; } catch { /* 忽略 */ }
    }
  }
  if (!obj) throw new Error('AI 返回的格式不对：' + s.slice(0, 120));

  const toStr = (x) => (typeof x === 'string' ? x : (x && (x.name || x.artist || x.title) || '')).trim();
  const artists = (Array.isArray(obj.artists) ? obj.artists : [])
    .map(toStr).filter(Boolean).slice(0, 12);

  const songs = (Array.isArray(obj.songs) ? obj.songs : [])
    .map((x) => (x && typeof x === 'object'
      ? { title: String(x.title || x.name || x.song || '').trim(), artist: String(x.artist || x.singer || '').trim() }
      : null))
    .filter((x) => x && x.title)
    .slice(0, 10);

  const lang = typeof obj.lang === 'string' ? obj.lang.trim() : '';
  return { artists, songs, lang };
}

/** 调 MoeKoe 搜索接口；返回 { lists, reachable, error } */
async function searchSongs(keyword) {
  const q = encodeURIComponent(keyword);
  let reachable = false;
  let error = '';
  for (const port of API_PORTS) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/search?keywords=${q}&page=1&pagesize=8&type=1`, { method: 'GET', signal: AbortSignal.timeout(4000) });
      if (!res.ok) { error = `HTTP ${res.status}（端口 ${port}）`; continue; }
      const j = await res.json();
      reachable = true;
      if (j?.status === 1 && Array.isArray(j.data?.lists)) return { lists: j.data.lists, reachable: true, error: '' };
    } catch (e) { error = String(e?.message || e); }
  }
  return { lists: [], reachable, error };
}

/** 把搜索结果转成播放器认识的结构 */
function toSong(s) {
  const cover = (s.Image || s.trans_param?.union_cover || '').replace('{size}', '240');
  return {
    hash: s.FileHash || s.hash,
    name: s.OriSongName || s.songname || s.SongName || '',
    author: s.SingerName || s.author_name || '',
    cover,
    timelen: s.Duration || s.time_length || 0,
  };
}

const normName = (x) => String(x || '').toLowerCase().replace(/[\s·・,，、&]/g, '');

/** 搜索结果的歌手是否就是这位 */
function artistMatches(song, artist) {
  const sa = normName(song.SingerName || '');
  const a = normName(artist);
  if (!sa || !a) return false;
  return sa.includes(a) || a.includes(sa);
}

/** 歌名+歌手匹配（用于用户点名具体歌） */
function pickBest(list, title, artist) {
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '');
  const t = norm(title);
  const a = norm(artist);
  let best = null;
  let bestScore = -1;
  for (const s of list) {
    const sn = norm(s.OriSongName);
    const sa = norm(s.SingerName);
    let score = 0;
    if (sn === t) score += 100;
    else if (sn.includes(t) || t.includes(sn)) score += 50;
    if (a && sa && (sa.includes(a) || a.includes(sa))) score += 40;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore >= 50 ? best : null;
}

/** 按计划取歌 */
async function resolvePlan(plan) {
  const out = [];
  let apiReachable = false;
  const search = async (keyword) => {
    const r = await searchSongs(keyword);
    if (r.reachable) apiReachable = true;
    return r.lists;
  };
  const seen = new Set();
  const seenNames = new Set();
  const push = (s) => {
    const song = toSong(s);
    if (!song.hash) return;
    const nameKey = normName(song.name) + '|' + normName(song.author);
    if (seen.has(song.hash) || seenNames.has(nameKey)) return;
    seen.add(song.hash);
    seenNames.add(nameKey);
    out.push(song);
  };

  // 1) 按歌手取歌：搜索结果里保留歌手名对得上的那些
  for (const artist of plan.artists) {
    const list = await search(artist);
    let hits = list.filter((s) => artistMatches(s, artist));

    // 用户要求了语言（如“粤语”）→ 只留该语言的；该歌手一首都没有才不过滤
    if (plan.lang) {
      const byLang = hits.filter((s) => String(s.trans_param?.language || '').includes(plan.lang));
      if (byLang.length) hits = byLang;
    }

    // 搜索完全对不上歌手名时，退而取前几条（按歌手名搜的第一页通常还是他）
    const use = (hits.length ? hits : list).slice(0, 5);
    for (const s of use) push(s);
  }

  // 2) 用户点名的歌
  for (const it of plan.songs) {
    const kw = `${it.title} ${it.artist}`.trim();
    const list = await search(kw);
    const best = pickBest(list, it.title, it.artist);
    if (best) push(best);
  }

  // 打散：避免歌手扎堆
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return { songs: out.slice(0, 30), apiReachable };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'ping') {
        sendResponse({ ok: true, version: BG_VERSION });
      } else if (msg?.type === 'ai-generate') {
        const content = await chat(msg.prompt, msg.config || {}, 0.6);
        const plan = parsePlan(content);
        const { songs, apiReachable } = await resolvePlan(plan);
        sendResponse({
          ok: true,
          songs,
          apiReachable,
          total: plan.artists.length + plan.songs.length,
          plan,
          artists: plan.artists,
        });
      } else if (msg?.type === 'search') {
        const { lists, reachable } = await searchSongs(msg.keyword || '');
        sendResponse({ ok: true, songs: lists.map(toSong).filter((s) => s.hash), apiReachable: reachable });
      } else {
        sendResponse({ ok: false, error: 'unknown message' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true; // 异步
});
