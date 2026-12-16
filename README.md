# AI 临时歌单（MoeKoe 插件）· v1.2.3

输入一句话，AI 理解你的要求，挑出对应的歌手，按歌手在酷狗搜歌，拼成一张临时歌单。
**不建账号歌单、不写收藏**，听完即走。

## 功能

- 一句话生成歌单：如「来点欧美摇滚」「来点术曲」「适合下雨天的粤语慢歌」
- 临时歌单：只存在内存里，不落盘、不改收藏 / 账号歌单
- 单曲播放：点歌单里任意一首，直接播这一首
- 整单播放：点「播放这些歌」，替换当前播放队列
- 悬浮按钮平时隐藏，鼠标移到右下角才浮现；按钮与面板都是半透明液态玻璃
- 需要自己的 AI 接口（OpenAI 兼容），API 配置存在本机扩展存储里
- 插件卡片右侧的「设置」是一个给项目点 GitHub Star 的小引导
- 权限：`https://*/*`（访问你填的任意 OpenAI 兼容 API）与 `http://127.0.0.1/*`（本机搜索接口）；不申请 file/ftp/任意外网 http

## 原理

```
输入要求
  │
  ▼ AI（chat/completions，OpenAI 兼容）
{ artists: 6~10 位代表性歌手, songs: 可选的具体歌, lang: 语言 }
  │
  ▼ 按歌手逐位搜酷狗：/search?keywords=歌手&pagesize=8&type=1
  │   · 只保留 SingerName 能对上这位歌手的
  │   · 用户说了语言（英语/粤语/日语…）就用 trans_param.language 过滤
  │
  ▼ 同名+同歌手去重 → 打散 → 取 30 首
  │
  ▼ 点播：addSongToQueue(hash,name,img,author)
     整单：addPlaylistToQueue(songs)
```

- 歌单生成走「理解 → 歌手 → 搜索」，不要求 AI 猜中具体歌名
- `content.js` 只做面板和显隐；AI 调用与搜索在 `background.js`（service worker）
- 播放由 `inject.js` 在页面主世界完成：从 `#app._vnode` 组件树里找到
  `PlayerControl` 组件 exposed 的方法（MoeKoe 1.7.3 / Vue 3.5 下 `app._instance` 是 null）
- 搜索走 MoeKoe 的内置 API（1.7.3 是 6520）；如装了「推荐增强代理」则走 6530 转发

## 安装

1. MoeKoe → 设置 → 插件 → **从本地安装** → 选 `ai-playlist-1.2.3.zip`
2. 装完如果没有变化，刷新页面（Ctrl+R）或重启 MoeKoe
3. 鼠标移到页面右下角 → 出现 ✦ → 点开 → 右上角 **⚙** 填：
   - **API Base**：`https://api.openai.com/v1` / `https://api.deepseek.com/v1` / 任意 OpenAI 兼容地址
   - **API Key**：你的 key
   - **Model**：`gpt-4o-mini` / `deepseek-chat` 等
4. 输入要求 → 点「生成歌单」→ 点任意一首播放，或点「播放这些歌」

## 可能的突发情况

| 现象 | 原因 / 处理 |
|---|---|
| 看不到 ✦ | 按钮平时隐藏，鼠标移到右下角才出现；还是没有就刷新页面或重新加载插件 |
| 提示「还没配置 API Key」 | 打开面板右上角 ⚙ 填 API（Base / Key / Model） |
| AI 接口 401 / 404 | Base 地址、Key、模型名不对；确认接口兼容 OpenAI 格式 |
| 「AI 返回的格式不对」 | 模型没按 JSON 返回，重试或换一个更强的模型 |
| 「本地搜索接口没有响应」 | MoeKoe 内置 API（6520）和推荐增强代理（6530）都没应答；确认 MoeKoe 在运行，或重启 MoeKoe |
| 「一首歌都没搜到」 | 本地接口正常但歌手名太冷门，换个说法或让 AI 换一批歌手 |
| 「找不到播放器」 | MoeKoe 版本变了，`PlayerControl` 的暴露方式变了，需要更新插件 |
| 点播放没反应 | 播放方法签名可能变了（1.7.3 是 `addSongToQueue(hash,name,img,author)`） |
| 生成的歌不对味 | 要求写具体一点（语言 / 年代 / 风格），AI 给歌手也看模型水平 |
| 重装/升级后 API 配置没了 | API 配置存在扩展本地存储，卸载会清掉，重新填一次 |
| 插件没出现在设置→插件 | 确认 zip 的第一层文件夹里直接有 `manifest.json`（MoeKoe 安装器要求） |

## 更新记录

- v1.2.3：AI 请求增加 45 秒超时，本地搜索请求增加 4 秒超时，避免接口无响应时界面一直停在「AI 正在想…」。
- v1.2.2：插件卡片新增「设置」弹窗，只放 GitHub Star 引导。
- v1.2.1：新增 128×128 插件图标（`icons/icon128.png`，manifest 里声明 `icons`），市场插件列表可显示图标。
- v1.2.0：网络权限从 `<all_urls>` 收窄为 `https://*/*` + `http://127.0.0.1/*`（AI 接口仍支持任意 HTTPS 的 OpenAI 兼容地址）；API Base 只接受 HTTPS 或本机回环地址，填错会当场提示；本地搜索接口完全无响应时单独提示，不再和「搜不到歌」混在一起；补全 6530/6520/6521 端口注释。
