# 魅族小窗全手势 · jinsb 源仓库

Flyme 3.0 风格**自由小窗**（不是左右分屏）的 jinsb 插件源。  
在 jinsb 的「源」里添加本仓库的 GitHub Pages 地址即可直接安装「魅族小窗全手势」。

## 添加到 jinsb

在 jinsb → **源 / Sources** 里添加：

```
https://wubarlynn.github.io/jinsb-meizu-freeform/
```

（或完整地址 `https://wubarlynn.github.io/jinsb-meizu-freeform/repo.json`）

然后在「Tweaks / 插件」里安装并打开 **魅族小窗全手势**，设置里可按需调整。  
安装后如果手头注入的是已运行的 SpringBoard，重开一次 jinsb 的 Inject / 注销即可。

### 运行前提

- jinsb **1.0.11 及以上**（iOS 27.0–27.2.1，arm64e；不含 LiveContainer 版本）。
- 需要 jinsb 内置的 **MilkyWay 原生小窗托管**处于开启状态（jinsb 默认开启）。
  小窗里的真实 App 画面、保活、Scene 托管都由 jinsb 内置的原生 MilkyWay 完成；
  本仓库的脚本负责 Flyme 手势、窗口形态、扇形菜单与动画。
- 建议把 **PullOverX** 保持关闭，避免两个悬浮层互相打架。

## 已实现的手势

| 手势 | 行为 |
|---|---|
| 左下 / 右下角沿弧线向内滑 | 弹出扇形快捷菜单，沿弧滑动选择 App，松手以**普通小窗**打开 |
| 扇形里的「更多」 | 打开全部已安装应用列表，点选即以普通小窗打开 |
| 普通小窗底部指示条上滑 | 缩成**迷你窗**（跟手缩放 + 松手弹簧） |
| 普通小窗底部指示条下滑 | 进入**全屏**（也可在设置里改为关闭小窗） |
| 迷你窗单击 | 回到普通小窗 |
| 迷你窗双击 | 进入全屏 |
| 单击贴边耳朵 | 回到迷你窗 |
| 拖动迷你窗 | 跟手移动，松手吸附到安全区边缘 |
| 把迷你窗拖出屏幕左右边缘 | 贴边隐藏成「耳朵」，App 场景保持前台，声音继续 |
| 长按迷你窗 | 弹出菜单：改尺寸 小 / 中 / 大、关闭小窗 |
| 点击小窗外 | 可设为 双击关闭（默认）/ 单击关闭 / 不关闭 |
| 底部两侧上滑到屏幕上方（实验） | 把当前全屏 App 直接收成迷你窗 |

## 设置项

| key | 默认 | 说明 |
|---|---|---|
| enabled | 开 | 总开关 |
| cornerLeft / cornerRight | 开 | 左下 / 右下边角呼出 |
| fanApps | 6 个常用 App | 扇形快捷应用 bundle id（最多 6 个，逗号分隔） |
| outsideTap | 双击关闭 | 单击关闭 / 双击关闭 / 不关闭 |
| bubbleSize | 中 | 迷你窗默认尺寸 小 / 中 / 大 |
| downSwipeAction | 全屏 | 普通窗指示条下滑：全屏 或 关闭小窗 |
| bottomSwipe | 开 | 底部上滑到顶→迷你窗（实验，触发区避开底部中间 Home 条） |
| haptics | 开 | 触感反馈 |

## 已知限制

- jinsb 的「源」包只能下发 `tweak.js` 脚本，不能下发原生二进制；因此小窗托管复用 jinsb 内置的 MilkyWay 原生模块（默认开启）。如果把 MilkyWay 在 jinsb 里关掉，会退回自建空的 passthrough window，但保活/防挂起钩子不完整，不保证能用。
- 长按菜单的**静音**暂未实现（jinsb 脚本 API 没有可控的按 App 静音入口）；菜单提供尺寸 S/M/L 和关闭。
- 同时最多托管 2 个小窗（第 3 个会顶掉最早的）。
- 「更多」面板一次显示 16 个应用，超过可分页。
- 底部上滑到顶（B4）是实验功能，只接管底部左右两侧的窄条，不挡中间 Home 条；少数系统手势强势场景可能不触发。
- 仅按竖屏 iPhone 调参；横屏 / iPad 未专门适配。
- 未做：轻量打开系统分享入口（A3）、双指捏合缩放（C5）、完整复刻控制中心入口。
- 不实现左右分屏 / 分隔条；浮窗内系统相机仍受 jinsb 现有托管限制。

## 仓库结构

```
source/                             # 源模板（改这里）
  source.json
  icon.png
  tweaks/MeizuFreeform/
    package.json
    tweak.js
    icon.png
tools/make_source.py                # 来自 34306/jinsb，用来生成 GitHub Pages 产物
build.sh                            # 生成 repo.json / packages / icons 到仓库根目录
repo.json packages/ icons/ icon.png # GitHub Pages 实际下发的文件
```

修改 `source/` 后执行：

```sh
./build.sh
```

会把新的 `repo.json`、`packages/`、`icons/` 生成到仓库根目录（GitHub Pages 从根发布）。

## 实现说明

- 手势入口是 jinsb 脚本的 `hook("UIApplication", "sendEvent:", …)` + 挂在 MilkyWay passthrough window 上的透明触发区；
- 打开 App 时用 `MWSceneHelper.getFBScene_` / `createLayerHostView_` 取得 FBScene 的层托管视图，再包进 `MWWindowView`；
- 窗口形态通过修改 `MWWindowView` 的 frame 与圆角实现，弹簧用 45Hz 定时器按 `dampingRatio≈0.86` 计算，未使用 Blocks；
- 脚本只使用 jinsb 旧版脚本 API（`cls` / `hook` / `after` / `every` / `pref` / `onPrefs` / `onSwitch` / `log`），兼容 jinsb 1.0.11 与更新版本。

## License

MIT（见 `LICENSE`）。本仓库不包含 MilkyWay / PullOverX / jinsb 的源码。
