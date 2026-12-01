# Tuzes 的笔记

https://tuzes.github.io/ —— 运行时渲染的 Markdown 笔记站。

仓库里只存 `.md` 和图片，页面打开时由浏览器把 Markdown 渲染成 HTML，没有构建产物、没有数据库。

## 写笔记

在站点右上角点「新建笔记」，或打开现有笔记点「编辑」。默认进入「即时编辑」。点击已经排版的正文，就能在原处修改该段。按 `Ctrl` / `⌘` + `Enter` 完成该段并重新排版，普通段落按 `Enter` 可继续写下一段。需要修改 Frontmatter、脚注定义或整份 Markdown 时，可以切到「源码」或「并排」。草稿会自动保存在本机，也可以下载 `.md` 文件。新笔记支持中文路径和子目录，例如 `技术/在线编辑.md`。

「并排」模式可勾选「同步滚动」。右侧预览会跟随左侧源码所在的段落，输入触发重新渲染时也会重新对齐。

发布时点「发布到 GitHub」。按编辑器里的链接创建 [fine-grained personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)，只选 `Tuzes/Tuzes.github.io` 仓库，授予 `Contents: Read and write`。令牌只在这次发布界面使用，不写入仓库或浏览器草稿。确认后会提交到 `main`，由现有 GitHub Actions 流程更新 Pages。提交前如果发现 GitHub 上的版本有更新，界面会保留草稿，并提供下载草稿和载入新版的操作。

也可以在本地仓库写笔记：

1. 在 `notes/` 下新建 `.md`（可建子目录，中文文件名也可以）
2. 可选 frontmatter：

   ```yaml
   ---
   title: 标题
   date: 2026-12-01
   tags: [标签一, 标签二]
   ---
   ```

3. 图片放到 `notes/assets/`，正文里用相对路径引用：`![](assets/x.png)`
4. commit + push 到 `main`，约 1 分钟后线上生效

站内编辑器的「图片」按钮可以插入图片地址。仓库图片仍可放到 `notes/assets/`，在正文里填相对于当前笔记的路径。

## 本地预览

```bash
npm install
npm run dev        # 生成 _site/ 并在 http://127.0.0.1:8787/ 起服务
```

只重建目录（不启服务）：`npm run build`。
重新把依赖里的浏览器文件复制到 `assets/vendor/`：`npm run vendor`。

## 结构

```
index.html                    外壳
assets/app.js                 路由 / 渲染 / 热更新
assets/editor.js              在线编辑 / 草稿 / GitHub 提交
assets/visual-editor.js       即时编辑 / Markdown 段落映射
assets/styles.css             样式
assets/vendor/                第三方库（已提交，运行时不依赖 CDN）
notes/**.md                   笔记
notes/assets/                 图片
scripts/build-index.mjs       扫 md → notes/index.json + 打包 _site/
scripts/serve.mjs             本地静态服务器
.github/workflows/pages.yml   构建并部署到 GitHub Pages
```

## 部署说明

Pages 的 **Source 必须设为 "GitHub Actions"**（Settings → Pages）。

原因：分支部署会跑 Jekyll，把 `notes/*.md` 编译成 `*.html`，前端就取不到 Markdown 原文了。

另外 Pages 的 CDN 缓存是 `max-age=600` 且不认 `no-cache`，所以前端所有请求都带 `?v=<sha1>` 参数破缓存。

## 历史说明

初始版本是一个把 API Key 硬编码在 `index.html` 里的 SiliconFlow 调用示例，该文件已被替换。**那个 Key 已经公开很久，务必在服务商后台吊销。**
