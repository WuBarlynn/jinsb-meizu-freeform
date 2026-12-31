# 魅族小窗全手势 · jinsb 源仓库

Flyme 3.0 风格**自由小窗**（不是左右分屏）的 jinsb 插件源。  
2.1 起使用**自研轻量小窗引擎**：不依赖 MilkyWay / PullOverX，直接用 SpringBoard 的 `UIScenePresentationManager` 托管 App 实时画面，按系统方向旋转宿主窗口（横屏 / 竖屏自适应），过渡用原生 `CASpringAnimation`。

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

## 手势与控件（2.6）

| 操作 | 行为 |
|---|---|
| 桌面：左下 / 右下角向内滑 | 弹出扇形快捷菜单（圆形 App 图标），滑选后松手以普通小窗打开 |
| App 内：右侧靠下的细竖向小横条 | 点按展开扇形；按住向内拖滑选松手直接打开；再点空白处收起 |
| 扇形「更多」 | 打开用户安装 App 列表（带图标、可翻页） |
| 普通小窗手柄（竖屏下方、横屏右侧） | 上滑收为迷你窗，下滑全屏打开 App，轻点打开控制菜单。拖动中可反向或取消 |
| 回桌面、进入多任务或切换前台 App | 检测到切换后，普通窗自动收为迷你窗，释放键盘焦点。已有迷你窗和贴边窗保留当前状态 |
| 迷你窗顶部小横条或窗体 | 拖动可自由移动，松手后按速度滑行一小段，向左右边缘拖出或快甩可贴边 |
| 迷你窗本体单击 / 长按 | 单击 → 弹簧动画恢复正常小窗；长按 → 控制菜单（尺寸、迷你、全屏、关闭） |
| 迷你窗右上角 × | 关闭小窗 |
| 贴边耳朵 | 轻点或向内拖出，恢复到贴边前的高度 |
| 控制菜单「小 / 中 / 大」 | 单独设置当前窗口的迷你尺寸。迷你窗立即缩放，普通窗在下次收起时生效 |
| 菜单 / 横条「全屏」 | 关闭小窗，直接启动该 App 进入真实全屏（不是放大托管画面） |
| 点击小窗外 | 单击关闭（默认）/ 双击关闭 / 不关闭 |

> 迷你窗画面与普通窗画面都按等比缩放；横屏 / 竖屏会自动切换宿主窗口方向与坐标。  
> 普通窗的横条悬浮在窗口下方，不挡 App 底部按钮。

## 设置项

| key | 默认 | 说明 |
|---|---|---|
| enabled | 开 | 总开关 |
| cornerLeft / cornerRight | 开 | 桌面左下 / 右下边角呼出 |
| cornerInApps | 关 | App 内也显示底部角标（实验） |
| appSideBar | 开 | App 内显示侧边细竖条 |
| sideBarSide | 右侧 | 侧边竖条位置：右侧 / 左侧 |
| sideBarY | 0.78 | 侧边竖条高度（屏幕比例 0.35–0.95） |
| fanApps | 6 个常用 App | 扇形快捷应用 bundle id（最多 6 个，逗号分隔） |
| maxWindows | 2 | 最多同时小窗数（1–3） |
| outsideTap | 单击关闭 | 单击关闭 / 双击关闭 / 不关闭 |
| bubbleSize | 中 | 迷你窗默认尺寸 小 / 中 / 大 |
| haptics | 开 | 触感反馈 |

## 已知限制

- 普通窗使用系统键盘，迷你与贴边状态释放焦点。输入法和多任务检测依赖系统私有接口，具体表现可能随系统版本变化。
- 常规缩放和切后台复用原画面。系统终止 App 或回收场景时，无法保证保留页面状态。
- 默认同时托管 2 个小窗，可选 1–3 个。超出上限时关闭最早使用的窗口。
- 「更多」面板一次 16 个 App，超过可翻页。
- 仅按 iPhone 调参；已适配横竖屏切换，iPad 未适配。
- 未做：轻量打开系统分享入口（A3）、双指捏合缩放、底部上滑到顶（B4）、静音菜单、全屏 App 底部上滑变迷你。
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

## 维护与验证

运行时入口是 `source/tweaks/MeizuFreeform/tweak.js`。每个窗口保留原尺寸的 `presentationView`，只调整外层容器的中心和比例。手势驱动窗口位置，松手后交给 Core Animation。场景管理单独处理前后台变化、键盘焦点和失效场景的替换。

修改 `source/` 后运行 `node --test tests/freeform.test.js`。测试模拟 jinsb 桥接和场景变化。发布前更新 `package.json` 中的版本号，用 `./build.sh` 或 `python tools/make_source.py source -o .` 生成源索引与安装包。

2.6.2 首次回归：先更新插件并重新 Inject，单独开关本插件，分别在桌面和 App 内等候 30 秒。若仍注销，先关闭插件，保留对应时刻的 SpringBoard .ips 崩溃日志和 JinSB 日志，再继续定位。不要频繁重复启用。确认稳定后，建议在小窗里打开可滚动页面并记住当前位置，连续切换三档尺寸，再切换 App、进入多任务、回桌面并恢复小窗。检查画面是否闪黑、滚动位置是否保留，以及键盘是否随普通窗恢复。横屏再测一次拖动、贴边和手势中断。

## 更新记录

- **2.6.2（启动稳定性修复）**：取消 2.6.1 在宿主尚未显示时建立 UIUpdateLink 及设置原生高刷新率的调用，动画和拖动保留已有实现，由系统决定刷新率。左右桌面扇形改为第一次手势时创建并缓存。宿主在隐藏状态初始化，失败时隐藏并降级窗口，避免定时器反复初始化。新增启动失败、重试及原生调用回归覆盖。尚待真机验证 SpringBoard 注销是否消失。
- **2.6.1**：桌面左右下角恢复独立滑动识别，回桌面时刷新热区并预加载两侧扇形。拖动时窗体、手柄与关闭按钮共用一次变换，松手再更新布局。拖动及窗口过渡按屏幕能力请求刷新率，实际帧率由系统调度。
- **2.6.0**：打开、收起、还原、改尺寸和贴边使用可中断的弹簧动画。手柄和迷你窗支持跟手拖动与速度判断，扇形滑选减少边界抖动。修复单窗尺寸选择无效，减少改尺寸时的画面重排。切后台自动收为迷你窗，仅在托管场景需要时修正前台状态。
- **2.5.0**：渲染回到 `UIScenePresentationManager` presentationView（实时内容 + appearanceStyle 2）；打开小窗时用 `SBKeyboardFocusController deferFromSBWindowScene:toTarget:lockReason:`（`SBKeyboardFocusTarget targetForFBScene:` + `SBKeyboardFocusLockReason.transientOverlayOwningKeyboard`）把键盘焦点锁到小窗 App，关闭时释放；系统键盘作为独立键盘窗口正常显示，不再手工搬键盘图层。
- **2.4.7**：输入法场景 hook 增强：尝试把参数当作 presenter / FBScene / view / window 四种情况接管并提级到 3500，日志输出参数详情。
- **2.4.6**：新增 hook `SBInputUISceneController scenePresenter:didPresentScene:`，输入法场景呈现时把对应 presenter/window 提到 windowLevel 3500 并取消隐藏。
- **2.4.5**：键盘层改用 `bounds` + `center` + `frame` 三管齐下设置全屏并每 tick 维持。
- **2.4.4**：键盘层加入 MeizuKb 后强制 `setFrame` 全屏 + `layoutIfNeeded`，每次 tick 重新应用 frame/显示并打印设置后的 frame，便于排查。
- **2.4.3**：键盘层改放到独立的 `MeizuKb` 全屏透传窗口（windowLevel 3002，随当前方向旋转），不再直接挂在主宿主窗口下。
- **2.4.2**：键盘层识别扩展为递归检查类名含 `Keyboard` / `ExternalSceneLayerHost`（覆盖 `_UIKeyboardLayerHostView` 及包装层），命中后移到小窗外全屏托管。
- **2.4.1**：键盘层重建改为按 layer contextID 变化触发（不再只看数量），外部键盘层保留原生 frame 全屏上屏，并每秒重新 setForeground 保持场景活跃。
- **2.4.0**：渲染从 `UIScenePresentationManager` 切到 `_UISceneLayerHostContainerView` 场景图层宿主；`_UIExternalSceneLayerHostView`（键盘层）单独全屏托管，修复小窗内输入法黑屏/不可用；横屏普通窗最大高度由 74% 提高到 88%，控制横条改为窗口侧边的竖向胶囊；主内容层仍按等比缩放在窗内。
- **2.3.3**：锁屏界面隐藏侧边细竖条（`SBLockScreenManager isUILocked` 检测）。
- **2.3.2**：扇形默认应用再去掉抖音：微信/QQ/得力e+/滴滴/小红书。
- **2.3.1**：扇形默认应用去掉网易云，顺序调整为微信/QQ/抖音/得力e+（`com.delicloud.app.smartoffice`）/滴滴/小红书。
- **2.3.0**：设置项补齐：`cornerInApps` 开关、`appSideBar` 开关、`sideBarSide` 左右位置、`sideBarY` 高度滑块、`maxWindows` 小窗数滑块；设置改动即时生效，侧边条自动左右镜像。
- **2.2.2**：侧边竖条胶囊加粗到 9×72pt，白线加粗到 3×46pt（触控区 26×96）。
- **2.2.1**：App 内右侧竖条改细（视觉胶囊 6×72 + 白线 2×34），下移至约 78% 高度，触控区 24×96。
- **2.2.0**：桌面恢复底部左右角扇形手势；App 前台（`SpringBoard isShowingHomescreen == NO`）自动显示右侧靠下的细竖向小横条（12×76 深色胶囊 + 白色竖条，触控区 34×108），点按或按住向内拖展开侧边扇形；桌面隐藏侧边条，App 内隐藏底部角标。
- **2.1.7**：触发区改到左侧/右侧边缘靠下位置（宽 50pt，从屏幕 48% 高度到底部上方 10%），不再依赖底部角落；从侧边向内滑出侧边扇形（扇形以手指高度为轴心向内展开）。
- **2.1.6**：扇形默认应用更新：最后两项改为滴滴（`com.xiaojukeji.didi`）和小红书（`com.xingin.discover`），替换错误的 xhs/taobao id。
- **2.1.5**：底部左右角触发区扩大（约 137×220，覆盖底边并向上延伸）；贴边时不销毁/隐藏 presenter，改成把窗口移到屏外保持画面常驻，恢复时不再重建（修复贴边恢复黑屏）；窗口层级 2001；全屏启动改用 FBSOpenApplicationService。
- **2.1.4**：触发区改回底部左右角，上移 38pt 避开系统 Home 手势条；修正 L/R 侧别映射（左滑开左扇形、右滑开右扇形）；扇形从底部角向上展开。
- **2.1.3**：触发角统一移到屏幕左上 / 右上（避开底部系统 Home 手势区），任意 App 内都能唤出扇形；扇形从顶部角向下展开（左上角朝右下展开）。
- **2.1.2**：修正横屏方向（此前上下颠倒）；横屏触发角改到左上 / 右上，扇形向下展开（左上角向右侧/下方展开）；迷你窗 / 贴边状态下不再用全屏遮罩拦截背景 App，可直接操作后面的软件；从贴边耳朵恢复时重建 presenter 防止黑屏；普通窗仍保留点外关闭。
- **2.1.1**：修复宿主窗口坐标系（横屏 / 竖屏按 `activeInterfaceOrientation` 旋转，解决迷你窗全黑 / 全屏被截断 / 扇形图标异常大）；小窗画面等比缩放；普通↔迷你改原生 `CASpringAnimation` 弹簧过渡；普通窗下方横条重新居中；迷你窗新增顶部拖动横条，点击迷你窗本体弹簧恢复正常窗；扇形容错热区扩大为 84×84；全屏改为关闭小窗并直接启动真实 App。
- **2.0.0**：换掉 MWWindowView 引擎 → SpringBoard `UIScenePresentationManager` 的 presenter 实时呈现；手势改用原生 `UIGestureRecognizer`（`SBCaptureHardwareButton` target-action 分发），不再 hook 触摸事件；过渡动画改用原生 `UIView beginAnimations`；普通窗手柄移到窗口下方，不再占应用内容；迷你窗加 ×；全屏顶部加「还原 / 迷你 / 关闭」；移除 MilkyWay 依赖。
- **1.0.2**：更多列表只取 `LSApplicationWorkspace` 的 User 应用（约 218 个）。
- **1.0.1**：真实 App 图标 + 圆形扇形图标；取消全局 `UIApplication sendEvent:` hook；原生弹簧动画。

## License

MIT（见 `LICENSE`）。本仓库不包含 MilkyWay / PullOverX / jinsb 的源码；手势 target-action 与 presenter 用法参考了社区公开实现思路。
