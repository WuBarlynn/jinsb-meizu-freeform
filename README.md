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
| bottomSwipe | 关 | 底部上滑到顶→迷你窗（实验；默认关闭，避免抢占底部 Home 条/系统手势） |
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

- 所有可交互区域（边角/底部触发区、窗外遮罩、指示条、迷你窗触控层、耳朵、面板/菜单遮罩）都是透明 `UIImageView` 捕获视图；只 hook `UIImageView` 的 `touchesBegan/Moved/Ended/Cancelled`。不 hook 全局 `UIApplication sendEvent:`，其它 App 与桌面的滑动不经过 JS。
- 指示条是 120×30 的实际可触摸热区（内含 76×5 小胶囊），迷你窗有独立整窗触控层，保证触摸不会被托管 App 吃掉。
- 打开 App 用 `MWSceneHelper.getFBScene_` / `createLayerHostView_` 取得 FBScene 的层托管视图，再包进 `MWWindowView`；图标用 SpringBoard 的 `UIImage _applicationIconImageForBundleIdentifier:format:`，扇形与更多面板显示真实 App 图标（扇形为圆形裁剪）。
- 窗口形态切换由原生 `CASpringAnimation` 完成（stiffness 250 / damping 27 / mass 1，约 0.5s，阻尼比≈0.86），不再用 JS 定时器逐帧改 frame；拖动跟手时每帧只改一次 windowView frame。
- 脚本只使用 jinsb 旧版脚本 API（`cls` / `hook` / `after` / `every` / `pref` / `onPrefs` / `onSwitch` / `log`），兼容 jinsb 1.0.11 与 jinsb 2.0。

## 更新记录

- **1.0.1**：修复真机反馈——扇形改为圆形 App 图标；更多面板/扇形恢复真实图标（`UIImage _applicationIconImageForBundleIdentifier:format:`）；取消全局 `UIApplication sendEvent:` hook，改用 `UIImageView` 捕获视图，解决拖慢整个系统滑动、滑动手势失效的问题；窗口动画改用原生 `CASpringAnimation` 解决掉帧；更多面板改用 `SBApplicationController.allApplications` 并记录点击日志；底部上滑（B4）默认关闭以免占用底部手势区。

## License

MIT（见 `LICENSE`）。本仓库不包含 MilkyWay / PullOverX / jinsb 的源码。
