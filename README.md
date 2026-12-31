# 魅族小窗全手势 · jinsb 源仓库

Flyme 3.0 风格**自由小窗**（不是左右分屏）的 jinsb 插件源。  
2.0 起改为**自研轻量小窗引擎**：不依赖 MilkyWay / PullOverX，直接用 SpringBoard 的 `UIScenePresentationManager` 托管 App 实时画面，手势走原生 `UIGestureRecognizer`，过渡用原生 `UIView` 动画。

## 添加到 jinsb

在 jinsb → **源 / Sources** 里添加：

```
https://wubarlynn.github.io/jinsb-meizu-freeform/
```

（或完整地址 `https://wubarlynn.github.io/jinsb-meizu-freeform/repo.json`）

然后在「Tweaks / 插件」里安装并打开 **魅族小窗全手势**，设置里可按需调整。  
更新后需要把 jinsb 从后台划掉重新打开并重新 Inject 才会加载新版本脚本。

### 运行前提

- jinsb **2.0 及以上**（iOS 27.0–27.2.1，arm64e；不含 LiveContainer 版本）。
- **不再需要 MilkyWay**；建议把 jinsb 的 MilkyWay 开关关掉，少一层 hook 干扰。
- 小窗画面由 SpringBoard 的 presenter 实时呈现；不依赖 PullOverX。

## 手势 & 控件（2.0）

| 操作 | 行为 |
|---|---|
| 左下 / 右下角沿弧线向内滑 | 弹出扇形快捷菜单（圆形 App 图标），滑选后松手以普通小窗打开 |
| 扇形「更多」 | 打开用户安装 App 列表（带图标、可翻页） |
| 普通小窗**下方**的「拖动切换」胶囊 | 上滑 → 迷你窗；下滑 → 全屏；点按 → 打开菜单（尺寸 小/中/大、迷你、全屏、关闭） |
| 迷你窗单击 / 双击 / 拖动 | 单击 → 普通窗；双击 → 全屏；拖动跟手移动 |
| 迷你窗拖到屏幕左右边缘 | 贴边隐藏成耳朵，点耳朵回到迷你窗 |
| 迷你窗右上角 × | 关闭小窗 |
| 迷你窗长按 | 菜单（尺寸、迷你、全屏、关闭） |
| 全屏顶部悬浮条「还原 / 迷你 / 关闭」 | 从全屏恢复普通窗 / 变迷你 / 关闭（不会卡在全屏） |
| 点击小窗外 | 单击关闭（默认）/ 双击关闭 / 不关闭 |

> 普通窗的指示条不再放在窗口内容里，而是悬浮在窗口**下方**，不再挡住 App 底部按钮。  
> 全屏时不再依赖屏幕最底部的 Home 手势区，而是顶部悬浮按钮，随时可以还原/关闭。

## 设置项

| key | 默认 | 说明 |
|---|---|---|
| enabled | 开 | 总开关 |
| cornerLeft / cornerRight | 开 | 左下 / 右下边角呼出 |
| fanApps | 6 个常用 App | 扇形快捷应用 bundle id（最多 6 个，逗号分隔） |
| outsideTap | 单击关闭 | 单击关闭 / 双击关闭 / 不关闭 |
| bubbleSize | 中 | 迷你窗默认尺寸 小 / 中 / 大 |
| haptics | 开 | 触感反馈 |

## 已知限制

- 键盘：宿主内的键盘/输入法还没有像 PullOver Pro 那样单独缩放定位；在小窗里输入时键盘可能占满屏幕或表现不完整（后续适配）。
- 最多同时托管 2 个小窗（第 3 个会顶掉最早的）。
- 「更多」面板一次 16 个 App，超过可翻页。
- 仅按竖屏 iPhone 调参；横屏 / iPad 未适配。
- 未做：轻量打开系统分享入口（A3）、双指捏合缩放、底部上滑到顶（B4）、静音菜单。
- 不实现左右分屏 / 分隔条；浮窗内系统相机仍受 iOS 场景托管限制。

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

修改 `source/` 后执行 `./build.sh`。

## 更新记录

- **2.0.0**：换掉 MWWindowView 引擎 → SpringBoard `UIScenePresentationManager` 的 presenter 实时呈现；手势改用原生 `UIGestureRecognizer`（`SBCaptureHardwareButton` target-action 分发），不再 hook 触摸事件；过渡动画改用原生 `UIView beginAnimations`；普通窗手柄移到窗口下方，不再占应用内容；迷你窗加 ×；全屏顶部加「还原 / 迷你 / 关闭」；移除 MilkyWay 依赖。
- **1.0.2**：更多列表只取 `LSApplicationWorkspace` 的 User 应用（约 218 个）。
- **1.0.1**：真实 App 图标 + 圆形扇形图标；取消全局 `UIApplication sendEvent:` hook；原生弹簧动画。

## License

MIT（见 `LICENSE`）。本仓库不包含 MilkyWay / PullOverX / jinsb 的源码；手势 target-action 与 presenter 用法参考了社区公开实现思路。
