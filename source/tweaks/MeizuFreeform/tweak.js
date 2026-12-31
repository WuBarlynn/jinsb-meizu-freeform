// 魅族小窗全手势 (Meizu Freeform) for jinsb
// 2.6.1 自研轻量小窗引擎（固定场景画布 + 可打断的原生动画）：
//   - 用 SpringBoard 的 UIScenePresentationManager 托管 App 实时画面，不依赖 MilkyWay / PullOverX；
//   - 宿主窗口按 activeInterfaceOrientation 旋转，横屏 / 竖屏共用一套屏幕坐标；
//   - 画面等比缩放，迷你窗 / 普通窗切换用原生 CASpringAnimation；
//   - 普通窗下方横条上滑 → 贴边迷你窗；迷你窗可拖动，单击 → 普通窗；
//   - 「全屏」= 关闭小窗并直接启动真实 App，不再托管放大。

var active = false;
var switchOn = true;
var hostWindow = null;
var holder = null;
var outsideView = null;
var sideBar = null;
var sideBarKey = "";

var windows = [];
var cornerHits = [];
var fanState = null;
var cornerPan = null;
var cornerFans = {};
var warmingFans = false;
var sideBarVisible = null;
var motionRange;
var dragLink = null;
var activeDrags = 0;
var lastMotionAt = 0;
var moreState = null;
var menuState = null;
var outsideLastTap = 0;

var nextWinId = 1;
var iconCache = {};
var errLogged = {};
var allAppsCache = null;
var pendingOpens = {};
var lastDisplay = null;
var feedbackGenerator = null;
var gestureTargetObj = null;
var tickTimer = null;
var lastDbg = "";

var currentOrient = 1;
var currentScreen = [0, 0, 402, 874];

var GESTURE_TARGET = "SBCaptureHardwareButton";
var GESTURE_ACTION = "_captureButtonGestureRecognizerAction:";

// ---------------- 基础工具 ----------------
function C(name) {
  try { return cls(name); } catch (e) { return null; }
}
function noteErr(label, e) {
  if (errLogged[label]) return;
  errLogged[label] = true;
  try { log("[魅族小窗] " + label + ": " + String(e)); } catch (_) {}
}
function safe(label, fn, fallback) {
  try { return fn(); } catch (e) { noteErr(label, e); return fallback; }
}
function P(key, def) {
  try {
    var v = pref(key);
    if (v === undefined || v === null) return def;
    return v;
  } catch (e) { return def; }
}
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function pointIn(r, x, y) { return !!r && x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]; }
function white(a) { return safe("white", function () { return C("UIColor").colorWithWhite_alpha_(1, a); }, null); }
function black(a) { return safe("black", function () { return C("UIColor").colorWithWhite_alpha_(0, a); }, null); }
function rgb(r, g, b, a) { return safe("rgb", function () { return C("UIColor").colorWithRed_green_blue_alpha_(r, g, b, a); }, null); }
function clearColor() { return safe("clear", function () { return C("UIColor").clearColor(); }, null); }

function uiView(frame, bg, radius) {
  var V = C("UIView");
  if (!V) return null;
  var v = safe("uiView", function () { return V.alloc().initWithFrame_(frame); }, null);
  if (!v) return null;
  if (bg) safe("bg", function () { v.setBackgroundColor_(bg); });
  if (radius) {
    safe("radius", function () {
      v.layer().setCornerRadius_(radius);
      v.layer().setMasksToBounds_(true);
      v.setClipsToBounds_(true);
    });
  }
  return v;
}
function uiLabel(frame, text, size, color, align) {
  var L = C("UILabel");
  if (!L) return null;
  var l = safe("label", function () { return L.alloc().initWithFrame_(frame); }, null);
  if (!l) return null;
  safe("labelStyle", function () {
    l.setText_(String(text === undefined || text === null ? "" : text));
    if (color) l.setTextColor_(color);
    l.setFont_(C("UIFont").systemFontOfSize_(size));
    l.setTextAlignment_(align === undefined ? 1 : align);
    l.setNumberOfLines_(1);
    l.setAdjustsFontSizeToFitWidth_(true);
    l.setMinimumScaleFactor_(0.5);
    l.setBackgroundColor_(clearColor());
    l.setUserInteractionEnabled_(false);
  });
  return l;
}
function setFrameSafe(v, f) { if (v) safe("setFrame", function () { v.setFrame_(f); }); }
function removeView(v) { if (v) safe("removeView", function () { v.removeFromSuperview(); }); }
function bringFront(v) { if (v && holder) safe("bringFront", function () { holder.bringSubviewToFront_(v); }); }
function setHidden(v, hidden) { if (v) safe("setHidden", function () { v.setHidden_(!!hidden); }); }
function toArray(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  try {
    if (typeof x.count === "function") {
      var n = Number(x.count());
      var a = [];
      for (var i = 0; i < n; i++) { try { a.push(x.objectAtIndex_(i)); } catch (e) {} }
      return a;
    }
  } catch (e) {}
  try { var len = Number(x.length); if (len > 0) { var b = []; for (var j = 0; j < len; j++) b.push(x[j]); return b; } } catch (e) {}
  try { var all = x.allObjects(); if (Array.isArray(all)) return all; } catch (e) {}
  return [];
}

// ---------------- 屏幕 / 方向 ----------------
function appObj() {
  return safe("app", function () { return C("UIApplication").sharedApplication(); }, null);
}
function isHomeScreen() {
  var r = true;
  safe("homeScreen", function () {
    var app = appObj();
    if (app && app.respondsToSelector_("isShowingHomescreen")) r = !!app.isShowingHomescreen();
  });
  return r;
}
function isLockScreen() {
  var locked = false;
  safe("lockScreen", function () {
    var L = C("SBLockScreenManager");
    var m = L ? L.sharedInstance() : null;
    if (!m) return;
    if (m.respondsToSelector_("isUILocked")) locked = !!m.isUILocked();
    else if (m.respondsToSelector_("isLockScreenActive")) locked = !!m.isLockScreenActive();
  });
  return locked;
}
function hostScene() {
  return safe("hostScene", function () {
    var app = appObj();
    if (!app) return null;
    return app.windowSceneManager().embeddedDisplayWindowScene();
  }, null);
}
function activeOrientation() {
  var o = 1;
  safe("activeOrient", function () {
    var app = appObj();
    if (app && app.respondsToSelector_("activeInterfaceOrientation")) {
      var v = Number(app.activeInterfaceOrientation());
      if (v >= 1 && v <= 4) o = v;
    }
  });
  return o;
}
function hostBounds() {
  var r = null;
  safe("hostBounds", function () {
    var sc = hostScene();
    if (sc) {
      var b = sc.coordinateSpace().bounds();
      if (b && Number(b[2]) > 0 && Number(b[3]) > 0) r = [0, 0, Number(b[2]), Number(b[3])];
    }
  });
  return r || [0, 0, 402, 874];
}
function rawScreenBounds() {
  var r = null;
  safe("screen", function () {
    var b = C("UIScreen").mainScreen().bounds();
    if (b && Number(b[2]) > 0 && Number(b[3]) > 0) r = [0, 0, Number(b[2]), Number(b[3])];
  });
  return r || [0, 0, 402, 874];
}
function screenForOrientation(o, hb) {
  var landscape = (o === 3 || o === 4);
  var r = rawScreenBounds();
  if (r && ((r[2] > r[3]) === landscape)) return r;
  if (landscape) return [0, 0, hb[3], hb[2]];
  return [0, 0, hb[2], hb[3]];
}
function orientationMatrix(o) {
  if (o === 2) return [-1, 0, 0, -1, 0, 0];
  if (o === 3) return [0, 1, -1, 0, 0, 0];
  if (o === 4) return [0, -1, 1, 0, 0, 0];
  return [1, 0, 0, 1, 0, 0];
}
function isLandscape() { return currentOrient === 3 || currentOrient === 4; }
function screenRect() { return currentScreen; }

function applyOrientation(force) {
  var o = activeOrientation();
  var hb = hostBounds();
  var sr = screenForOrientation(o, hb);
  var changed = !!force || o !== currentOrient ||
    Math.abs(sr[2] - currentScreen[2]) > 0.5 || Math.abs(sr[3] - currentScreen[3]) > 0.5;
  if (!changed) return false;
  var oldScreen = currentScreen;
  currentOrient = o;
  currentScreen = sr;
  if (holder) {
    safe("orientWin", function () {
      holder.setTransform_([1, 0, 0, 1, 0, 0]);
      holder.setBounds_([0, 0, sr[2], sr[3]]);
      holder.setCenter_([hb[0] + hb[2] / 2, hb[1] + hb[3] / 2]);
      holder.setTransform_(orientationMatrix(o));
    });
    if (outsideView) setFrameSafe(outsideView, [0, 0, sr[2], sr[3]]);
    layoutCornerHits();
  }
  hideFan();
  cornerFans = {};
  hideMorePanel();
  hideMenu();
  for (var i = 0; i < windows.length; i++) {
    var win = windows[i];
    if (win.closing) continue;
    stopAnim(win);
    win.handlePan = win.miniDrag = win.earPan = null;
    resizeCanvas(win);
    if (win.mode === "docked") {
      applyFrame(win, dockFrame(win), "docked");
      showEar(win);
    } else {
      if (win.mode === "mini") win.miniPos = null;
      applyFrame(win, targetFrame(win, win.mode), win.mode);
    }
    updateChrome(win, win.mode);
  }
  orderOverlays();
  log("[魅族小窗] 方向 " + currentOrient + " 屏幕 " + Math.round(sr[2]) + "x" + Math.round(sr[3]) +
    (oldScreen[2] !== sr[2] || oldScreen[3] !== sr[3] ? "（尺寸变化）" : ""));
  return true;
}

// ---------------- 动画 ----------------
// 高刷只在滑动和大幅位移期间请求。由 UIKit 安排刷新，不给 JS 增加逐帧回调。
function prepareMotion() {
  if (motionRange !== undefined) return;
  motionRange = null;
  safe("motionRange", function () {
    var S = C("UIScreen");
    var fps = S && Number(S.mainScreen().maximumFramesPerSecond());
    if (fps >= 60) motionRange = [fps >= 120 ? 80 : 60, fps, fps];
  });
  if (!motionRange) return;
  safe("dragLink", function () {
    var Link = C("UIUpdateLink");
    if (!Link || !Link.respondsToSelector_("updateLinkForView:")) return;
    var link = Link.updateLinkForView_(holder);
    if (!link) return;
    link.setPreferredFrameRateRange_(motionRange);
    link.setRequiresContinuousUpdates_(true);
    whenGone(link, "setEnabled:", 0);
    dragLink = link;
  });
}
function setDragRate(enabled) {
  if (dragLink) safe("dragRate", function () { dragLink.setEnabled_(enabled); });
}
// 图层的 transform 是 CATransform3D。分开动画 position 和标量 scale，
// 避免把 CGAffineTransform 当作图层矩阵传入，也不需要 JS 逐帧跑定时器。
function animateProperty(layer, key, path, from, to, duration, spring) {
  if (!layer) return;
  function add(useSpring) {
    var Type = C(useSpring ? "CASpringAnimation" : "CABasicAnimation");
    if (!Type) return false;
    var anim = Type.animationWithKeyPath_(path);
    if (!anim) return false;
    anim.setFromValue_(from);
    anim.setToValue_(to);
    if (useSpring) {
      var speed = 0.42 / duration;
      anim.setMass_(1);
      anim.setDamping_(30 * speed);
      anim.setStiffness_(360 * speed * speed);
    }
    anim.setDuration_(duration);
    if (motionRange && (path === "position" || (path === "transform.scale" && duration >= 0.28))) {
      safe("animationRate", function () { anim.setPreferredFrameRateRange_(motionRange); });
    }
    layer.addAnimation_forKey_(anim, key);
    return true;
  }
  if (spring && safe("spring." + path, function () { return add(true); }, false)) return;
  safe("basic." + path, function () { add(false); });
}
function animatePosition(layer, from, to, duration) {
  if (Math.abs(from[0] - to[0]) < 0.25 && Math.abs(from[1] - to[1]) < 0.25) return;
  safe("animatePosition", function () {
    var V = C("NSValue");
    animateProperty(layer, "meizu.pos", "position", V.valueWithCGPoint_(from), V.valueWithCGPoint_(to), duration, true);
  });
}
function animateScale(layer, from, to, duration) {
  if (Math.abs(from - to) > 0.0001) animateProperty(layer, "meizu.scale", "transform.scale", from, to, duration, true);
}
function popIn(view, scale) {
  if (view) animateScale(view.layer(), scale || 0.4, 1, 0.32);
}
function fadeIn(view, duration) {
  if (view) animateProperty(view.layer(), "meizu.fade", "opacity", 0, 1, duration || 0.16, false);
}
function withTransaction(fn) {
  var tx = C("CATransaction");
  var began = tx && safe("begin", function () { tx.begin(); return true; }, false);
  try {
    if (began) safe("disableActions", function () { tx.setDisableActions_(true); });
    fn();
  } finally {
    if (began) safe("commit", function () { tx.commit(); });
  }
}

// ---------------- 应用信息与图标 ----------------
function appObject(bundle) {
  return safe("appObject", function () {
    var ctrl = C("SBApplicationController");
    return ctrl ? ctrl.sharedInstance().applicationWithBundleIdentifier_(bundle) : null;
  }, null);
}
function appDisplayName(bundle) {
  var a = appObject(bundle);
  if (a) {
    var n = safe("displayName", function () { return String(a.displayName()); }, "");
    if (n && n !== "null" && n !== "undefined" && n.length) return n;
  }
  return bundle;
}
function iconFor(bundle) {
  if (!bundle) return null;
  if (Object.prototype.hasOwnProperty.call(iconCache, bundle)) return iconCache[bundle];
  var img = null;
  safe("iconFor", function () {
    var UI = C("UIImage");
    if (UI) img = UI.call("_applicationIconImageForBundleIdentifier:format:scale:", bundle, 2, 3);
    if (!img && UI) img = UI.call("_applicationIconImageForBundleIdentifier:format:", bundle, 2);
  });
  iconCache[bundle] = img || null;
  return iconCache[bundle];
}
function makeIconView(bundle, size, circular, fallbackText) {
  var img = bundle ? iconFor(bundle) : null;
  var corner = circular ? size / 2 : size * 0.225;
  if (img) {
    var iv = safe("makeIcon", function () {
      var v = C("UIImageView").alloc().initWithFrame_([0, 0, size, size]);
      v.setImage_(img);
      v.setContentMode_(1);
      v.setUserInteractionEnabled_(false);
      v.layer().setCornerRadius_(corner);
      v.layer().setMasksToBounds_(true);
      v.setClipsToBounds_(true);
      return v;
    }, null);
    if (iv) return iv;
  }
  var tile = uiView([0, 0, size, size], rgb(0.16, 0.16, 0.18, 0.94), corner);
  if (!tile) return null;
  safe("tileUI", function () { tile.setUserInteractionEnabled_(false); });
  var name = fallbackText || (bundle ? appDisplayName(bundle) : "");
  var ch = name && name.length ? name.charAt(0) : "?";
  var lb = uiLabel([0, 0, size, size], ch, size * 0.42, white(0.96), 1);
  if (lb) safe("tileAddL", function () { tile.addSubview_(lb); });
  return tile;
}
function makeAppTile(bundle, size) { return makeIconView(bundle, size, false, null); }
function makeRoundIcon(bundle, size) { return makeIconView(bundle, size, true, null); }
function vibrate(style) {
  if (!P("haptics", true)) return;
  safe("haptic", function () {
    if (!feedbackGenerator) feedbackGenerator = C("UIImpactFeedbackGenerator").alloc().initWithStyle_(style || 0);
    if (feedbackGenerator) feedbackGenerator.impactOccurred();
  });
}
function toast(text) {
  if (!holder) return;
  safe("toast", function () {
    var sc = screenRect(), w = sc[2], h = sc[3];
    var tw = Math.min(w - 80, 300), th = 40;
    var t = uiView([(w - tw) / 2, h - 150, tw, th], rgb(0.12, 0.12, 0.14, 0.92), 20);
    if (!t) return;
    t.setUserInteractionEnabled_(false);
    var l = uiLabel([10, 0, tw - 20, th], String(text), 14, white(0.96), 1);
    if (l) t.addSubview_(l);
    holder.addSubview_(t);
    holder.bringSubviewToFront_(t);
    after(1.5, function () { removeView(t); });
  });
}

// ---------------- 原生手势识别 ----------------
function gestureTarget() {
  if (!gestureTargetObj) gestureTargetObj = C(GESTURE_TARGET).alloc().init();
  return gestureTargetObj;
}
function addGesture(kind, name, view, configure) {
  var Cls = C(kind);
  if (!Cls || !view) return null;
  var g = safe("addGesture", function () {
    return Cls.alloc().initWithTarget_action_(gestureTarget(), GESTURE_ACTION);
  }, null);
  if (!g) return null;
  return safe("gestureSetup", function () {
    g.setName_(name);
    if (configure) configure(g);
    view.addGestureRecognizer_(g);
    return g;
  }, null);
}

// ---------------- 宿主窗口 ----------------
function cleanupStaleWindows() {
  var sc = hostScene();
  if (!sc) return;
  safe("cleanupWindows", function () {
    var ws = toArray(sc.windows());
    for (var i = 0; i < ws.length; i++) {
      var w = ws[i];
      if (!w) continue;
      var d = String(w);
      if (d.indexOf("MeizuTest") >= 0 || d.indexOf("MeizuProbe") >= 0) {
        w.setHidden_(true);
        w.setWindowLevel_(0);
      } else if (d.indexOf("MeizuFreeform") >= 0 && w !== hostWindow) {
        w.setHidden_(true);
      }
    }
  });
}
function ensureHost() {
  if (!active || !switchOn) return false;
  if (holder) return true;
  cleanupStaleWindows();
  var app = appObj();
  var scene = hostScene();
  var h = null;
  var TW = C("SBFTouchPassThroughWindow");
  if (TW && scene) {
    h = safe("makeHost", function () {
      return TW.alloc().initWithWindowScene_role_debugName_(scene, null, "MeizuFreeform");
    }, null);
  }
  if (!h && scene) {
    var MW = C("MWPassthroughWindow");
    if (MW) h = safe("makeHostMW", function () { return MW.alloc().init(); }, null);
  }
  if (!h && scene) {
    var UW = C("UIWindow");
    if (UW) h = safe("makeHostUW", function () { return UW.alloc().initWithWindowScene_(scene); }, null);
  }
  if (!h) return false;
  hostWindow = h;
  holder = h;
  prepareMotion();
  safe("hostSetup", function () {
    h.setWindowLevel_(2001);
    h.setBackgroundColor_(clearColor());
    h.setHidden_(false);
    whenGone(h, "setHidden:", 1);
  });
  applyOrientation(true);
  var sc = screenRect();
  outsideView = uiView([0, 0, sc[2], sc[3]], null, 0);
  if (outsideView) {
    safe("outsideSetup", function () {
      outsideView.setBackgroundColor_(clearColor());
      outsideView.setUserInteractionEnabled_(true);
      outsideView.setHidden_(true);
    });
    addGesture("UITapGestureRecognizer", "meizu.outside", outsideView);
    holder.addSubview_(outsideView);
  }
  ensureCornerHits();
  layoutCornerHits();
  refreshCornerVisibility();
  if (!errLogged.hostReady) {
    errLogged.hostReady = true;
    log("[魅族小窗] 宿主就绪（自研 presenter 引擎 2.6.1）");
  }
  return true;
}

// 边角触发区：左下 / 右下各一个较大的透明热区，带原生 pan 手势
function ensureCornerHits() {
  if (!holder || !active || cornerHits.length === 2) return;
  for (var s = 0; s < 2; s++) {
    var side = s === 0 ? "L" : "R";
    if (cornerHits.some(function (hit) { return hit.side === side; })) continue;
    var v = uiView(cornerFrame(side), clearColor(), 0);
    if (!v) continue;
    v.setUserInteractionEnabled_(true);
    if (!addGesture("UIPanGestureRecognizer", "meizu.corner." + side, v)) continue;
    holder.addSubview_(v);
    cornerHits.push({ view: v, side: side });
  }
}
function cornerFrame(side) {
  var sc = screenRect();
  // 向上扩到 Home 手势区上方，保留原先从最底边起滑的位置。
  return [side === "L" ? 0 : sc[2] - 84, sc[3] - 104, 84, 104];
}
function layoutCornerHits() {
  for (var i = 0; i < cornerHits.length; i++) {
    var hit = cornerHits[i];
    setFrameSafe(hit.view, cornerFrame(hit.side));
  }
}
function sideBarSide() {
  return String(P("sideBarSide", "右侧")) === "左侧" ? "left" : "right";
}
function sideBarTopY() {
  var h = screenRect()[3];
  var frac = Number(P("sideBarY", 0.78));
  if (!(frac >= 0.2 && frac <= 0.99)) frac = 0.78;
  var y = Math.round(h * frac - 48);
  return clamp(y, 54, Math.max(54, h - 160));
}
function ensureSideBar() {
  if (!holder || sideBar) return;
  var v = uiView([0, 0, 26, 96], null, 0);
  if (!v) return;
  safe("sideBarUI", function () {
    v.setBackgroundColor_(clearColor());
    v.setUserInteractionEnabled_(true);
  });
  var cap = uiView([12, 12, 9, 72], rgb(0.06, 0.06, 0.08, 0.62), 4.5);
  if (cap) {
    safe("sideBarCap", function () { cap.setUserInteractionEnabled_(false); });
    var bar = uiView([3, 13, 3, 46], white(0.95), 1.5);
    if (bar) {
      safe("sideBarBar", function () { bar.setUserInteractionEnabled_(false); });
      cap.addSubview_(bar);
    }
    v.addSubview_(cap);
  }
  addGesture("UIPanGestureRecognizer", "meizu.sidebar.pan", v);
  addGesture("UITapGestureRecognizer", "meizu.sidebar.tap", v);
  holder.addSubview_(v);
  setHidden(v, true);
  sideBar = v;
}
function layoutSideBar() {
  if (!holder || !sideBar) return;
  var sc = screenRect(), w = sc[2];
  var side = sideBarSide();
  var x = side === "left" ? 0 : w - 26;
  setFrameSafe(sideBar, [x, sideBarTopY(), 26, 96]);
  var cap = null;
  safe("sideBarCapRef", function () { var ss = sideBar.subviews(); if (ss && ss.length) cap = ss[0]; });
  if (cap) setFrameSafe(cap, [side === "left" ? 5 : 12, 12, 9, 72]);
}
function desktopVisible() {
  if (isHomeScreen()) return true;
  // 回桌面的过渡中 isShowingHomescreen 可能滞后。只在前台查询确实可用时补判。
  return safe("desktopVisible", function () {
    var app = appObj();
    if (!app || !app.respondsToSelector_("_accessibilityFrontMostApplication")) return false;
    var front = app.call("_accessibilityFrontMostApplication");
    return (!front || String(front.bundleIdentifier()) === "com.apple.springboard") && !switcherVisible();
  }, false);
}
function refreshCornerVisibility() {
  if (!holder) return;
  ensureCornerHits();
  var enabled = active && switchOn && !isLockScreen();
  var home = enabled && desktopVisible();
  var showCorners = enabled && (home || !!P("cornerInApps", false));
  var needsFan = false;
  for (var i = 0; i < cornerHits.length; i++) {
    var hit = cornerHits[i];
    var show = showCorners && !!P(hit.side === "L" ? "cornerLeft" : "cornerRight", true);
    if (show && !cornerFans[hit.side === "L" ? "left" : "right"]) needsFan = true;
    if (hit.visible === show) continue;
    hit.visible = show;
    if (!show && cornerPan && cornerPan.side === hit.side) hideFan();
    setHidden(hit.view, !show);
    if (show && !fanState && !menuState && !moreState) bringFront(hit.view);
  }
  if (needsFan && !warmingFans) {
    warmingFans = true;
    after(0.25, warmCornerFans);
  }
  ensureSideBar();
  if (!sideBar) return;
  var showSide = enabled && !home && !!P("appSideBar", true);
  if (sideBarVisible !== showSide) {
    sideBarVisible = showSide;
    setHidden(sideBar, !showSide);
  }
  if (showSide) {
    var sc = screenRect(), key = Math.round(sc[2]) + "x" + Math.round(sc[3]);
    if (sideBarKey !== key) { sideBarKey = key; layoutSideBar(); }
  }
}
function orderOverlays() {
  if (!holder) return;
  safe("orderBack", function () { if (outsideView) holder.sendSubviewToBack_(outsideView); });
  for (var i = 0; i < windows.length; i++) {
    var win = windows[i];
    if (win.earView && win.mode === "docked") bringFront(win.earView);
  }
  for (var j = 0; j < cornerHits.length; j++) bringFront(cornerHits[j].view);
  if (sideBar) bringFront(sideBar);
  if (fanState && fanState.overlay) bringFront(fanState.overlay);
  if (moreState && moreState.overlay) bringFront(moreState.overlay);
  if (menuState && menuState.overlay) bringFront(menuState.overlay);
}

// ---------------- 窗口几何 / 动画 ----------------
function sceneSize(scene, fallback) {
  var sz = null;
  safe("sceneSize", function () {
    var f = scene.settings().frame();
    if (f && Number(f[2]) > 0 && Number(f[3]) > 0) sz = [Number(f[2]), Number(f[3])];
  });
  if (!sz) { var sc = screenRect(); sz = fallback || [sc[2], sc[3]]; }
  return sz;
}
function miniSizeFor(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var key = win.sizeKey || String(P("bubbleSize", "中"));
  // 先求最大档，再按比例缩小。横屏 App 竖屏显示时三档也能拉开差距。
  var long = Math.max(w, h) * 0.43;
  var maxWidth = aspect >= 1 ? Math.min(w * 0.5, h * 0.78 / aspect, long / aspect)
                            : Math.min(w * 0.58, h * 0.72 / aspect, long);
  var width = maxWidth * (key === "小" ? 27 : (key === "大" ? 43 : 35)) / 43;
  return [width, width * aspect];
}
function computeNormalFrame(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var nw = Math.min(w * 0.86, h * (isLandscape() ? 0.88 : 0.74) / aspect);
  var nh = nw * aspect;
  return [(w - nw) / 2, clamp((h - nh) / 2 - h * 0.02, 16, h - nh - 16), nw, nh];
}
function computeMiniFrame(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var geom = miniSizeFor(win);
  var bw = geom[0], bh = geom[1];
  if (!win.miniPos) {
    var side = win.miniSide || "right";
    var margin = Math.round(Math.min(w, h) * 0.035);
    var x = side === "left" ? margin : w - bw - margin;
    var y = Math.round(h * 0.58);
    if (y + bh > h - 44) y = h - bh - 44;
    if (y < 32) y = 32;
    // 多个普通窗一起收起时优先分居两侧，第三个使用上方空位。
    var other = w - bw - x;
    var slots = [[x, y], [other, y], [x, 44], [other, 44]];
    var leastOverlap = Infinity;
    for (var i = 0; i < slots.length; i++) {
      var pos = slots[i], overlap = 0;
      for (var j = 0; j < windows.length; j++) {
        var item = windows[j];
        if (item === win || item.mode !== "mini" || item.closing) continue;
        var f = item.frame;
        var dx = Math.min(pos[0] + bw, f[0] + f[2]) - Math.max(pos[0], f[0]);
        var dy = Math.min(pos[1] + bh, f[1] + f[3]) - Math.max(pos[1], f[1]);
        if (dx > 0 && dy > 0) overlap += dx * dy;
      }
      if (overlap < leastOverlap) { x = pos[0]; y = pos[1]; leastOverlap = overlap; }
      if (!overlap) break;
    }
    win.miniPos = [x, y];
  }
  var mx = clamp(win.miniPos[0], 8, w - bw - 8);
  var my = clamp(win.miniPos[1], 28, h - bh - 36);
  win.miniPos = [mx, my];
  return [mx, my, bw, bh];
}
function targetFrame(win, mode) {
  return mode === "mini" ? computeMiniFrame(win) : computeNormalFrame(win);
}
function centerOf(f) { return [f[0] + f[2] / 2, f[1] + f[3] / 2]; }
function centeredFrame(c, w, h) { return [c[0] - w / 2, c[1] - h / 2, w, h]; }
function dockFrame(win) {
  var f = computeMiniFrame(win);
  f[0] = win.dockSide === "left" ? -f[2] - 8 : screenRect()[2] + 8;
  return f;
}
// presentationView 一直保持场景原尺寸，只有实际场景尺寸变化才重排。
function resizeCanvas(win, sz) {
  sz = sz || sceneSize(win.scene, win.sceneSize);
  if (sz[0] === win.sceneSize[0] && sz[1] === win.sceneSize[1]) return;
  win.sceneSize = sz;
  win.aspect = sz[1] / sz[0];
  var bounds = [0, 0, sz[0], sz[1]];
  win.box.setBounds_(bounds);
  setFrameSafe(win.pview, bounds);
  setFrameSafe(win.miniOverlay, bounds);
}
// 容器 bounds 原点采用宿主坐标，内部沿用原窗口的几何和动画坐标。
// 只包住当前窗体和可见控件，不在屏幕其他位置增加全屏触控层。
function layoutGroup(win, f, mode) {
  var x = f[0], y = f[1], right = x + f[2], bottom = y + f[3];
  if (mode !== "docked") {
    var mini = mode === "mini", vertical = !mini && isLandscape();
    var c = controlCenter(f, mini ? 2 : 0);
    var halfW = mini ? 42 : (vertical ? 19 : 80);
    var halfH = mini ? 13 : (vertical ? 80 : 19);
    x = Math.min(x, c[0] - halfW);
    y = Math.min(y, c[1] - halfH);
    right = Math.max(right, c[0] + halfW);
    bottom = Math.max(bottom, c[1] + halfH);
  }
  win.groupCenter = [(right + x) / 2, (bottom + y) / 2];
  win.group.setBounds_([x, y, right - x, bottom - y]);
  win.group.setCenter_(win.groupCenter);
}
function applyFrame(win, f, mode) {
  var scale = f[2] / win.sceneSize[0];
  if (!(scale > 0)) return;
  var radius = Math.min(0.23 * Math.min(f[2], f[3]), mode === "normal" ? 26 : 20) / scale;
  if (win.miniHidden !== (mode !== "mini")) {
    win.miniHidden = mode !== "mini";
    setHidden(win.miniOverlay, win.miniHidden);
  }
  if (win.appliedRadius !== radius) {
    win.appliedRadius = radius;
    win.box.layer().setCornerRadius_(radius);
  }
  if (win.scale !== scale) {
    win.scale = scale;
    win.box.setTransform_([scale, 0, 0, scale, 0, 0]);
  }
  layoutGroup(win, f, mode);
  win.box.setCenter_(centerOf(f));
  win.frame = f.slice();
}
function visibleFrame(win) {
  if (win.motionUntil > Date.now()) {
    var f = safe("visibleFrame", function () {
      var layer = win.box.layer().presentationLayer();
      return layer && layer.frame();
    }, null);
    if (f && f[2] > 0 && f[3] > 0 && isFinite(f[0]) && isFinite(f[1])) return [f[0], f[1], f[2], f[3]];
  }
  return win.frame.slice();
}
function stopAnim(win) {
  if (win.dragOrigin) {
    win.dragOrigin = null;
    if (--activeDrags === 0) setDragRate(false);
    win.group.setTransform_([1, 0, 0, 1, 0, 0]);
  }
  if (!win.motionUntil) return;
  if (win.motionUntil > Date.now()) {
    safe("animRemove", function () {
      var layer = win.box.layer();
      layer.removeAnimationForKey_("meizu.pos");
      layer.removeAnimationForKey_("meizu.scale");
      layer.removeAnimationForKey_("meizu.radius");
      var views = win.chromeViews || [];
      for (var i = 0; i < views.length; i++) if (views[i]) views[i].layer().removeAnimationForKey_("meizu.pos");
    });
  }
  win.motionUntil = 0;
}
function animateWin(win, to, openingFrame, duration) {
  var from = openingFrame || visibleFrame(win);
  var dt = duration || 0.42;
  lastMotionAt = Date.now();
  ensureChrome(win);
  withTransaction(function () {
    stopAnim(win);
    var layer = win.box.layer();
    var radius = win.appliedRadius;
    applyFrame(win, to, win.mode);
    if (openingFrame) {
      holder.addSubview_(win.group);
      fadeIn(win.box, 0.14);
    }
    animatePosition(layer, centerOf(from), centerOf(to), dt);
    animateScale(layer, from[2] / win.sceneSize[0], win.scale, dt);
    if (radius && Math.abs(radius - win.appliedRadius) > 0.1) {
      animateProperty(layer, "meizu.radius", "cornerRadius", radius, win.appliedRadius, dt, true);
    }
    updateChrome(win, win.mode, from, dt);
    win.motionUntil = Date.now() + dt * 1000;
  });
}

// ---------------- 窗口悬浮控件 ----------------
function makeChromeView(frame, text, textColor, radius) {
  var v = uiView(frame, rgb(0.10, 0.10, 0.13, 0.88), radius === undefined ? frame[3] / 2 : radius);
  if (!v) return null;
  safe("chromeUI", function () { v.setUserInteractionEnabled_(true); });
  var lb = uiLabel([0, 0, frame[2], frame[3]], text, 12, textColor || white(0.96), 1);
  if (lb) v.addSubview_(lb);
  safe("chromeHide", function () { v.setHidden_(true); });
  return v;
}
function makeHandleView() {
  // 透明的大触控区 + 视觉上的深色胶囊和白色横条
  var v = uiView([0, 0, 160, 38], null, 0);
  if (!v) return null;
  safe("handleUI", function () { v.setUserInteractionEnabled_(true); });
  var cap = uiView([24, 6, 112, 26], rgb(0.06, 0.06, 0.08, 0.62), 13);
  if (cap) {
    safe("handleCapUI", function () { cap.setUserInteractionEnabled_(false); });
    var bar = uiView([28, 10.5, 56, 5], white(0.95), 2.5);
    if (bar) {
      safe("handleBarUI", function () { bar.setUserInteractionEnabled_(false); });
      cap.addSubview_(bar);
    }
    v.addSubview_(cap);
  }
  safe("chromeHide", function () { v.setHidden_(true); });
  return v;
}
function ensureChrome(win) {
  if (win.chromeViews) return;
  win.handle = makeHandleView();
  if (win.handle) {
    addGesture("UITapGestureRecognizer", "meizu.handle.tap." + win.id, win.handle);
    addGesture("UIPanGestureRecognizer", "meizu.handle.pan." + win.id, win.handle);
  }
  win.miniClose = makeChromeView([0, 0, 28, 28], "×", white(0.96), 14);
  if (win.miniClose) {
    addGesture("UITapGestureRecognizer", "meizu.minclose." + win.id, win.miniClose);
  }
  win.miniBar = uiView([0, 0, 84, 26], rgb(0.06, 0.06, 0.08, 0.62), 13);
  if (win.miniBar) {
    safe("miniBarUI", function () { win.miniBar.setUserInteractionEnabled_(true); });
    var mbar = uiView([22, 10.5, 40, 5], white(0.95), 2.5);
    if (mbar) {
      safe("miniBarInner", function () { mbar.setUserInteractionEnabled_(false); });
      win.miniBar.addSubview_(mbar);
    }
    safe("miniBarHide", function () { win.miniBar.setHidden_(true); });
    addGesture("UIPanGestureRecognizer", "meizu.mini.drag." + win.id, win.miniBar);
    addGesture("UITapGestureRecognizer", "meizu.mini.bartap." + win.id, win.miniBar);
  }
  win.chromeViews = [win.handle, win.miniClose, win.miniBar];
  for (var i = 0; i < win.chromeViews.length; i++) {
    if (win.chromeViews[i]) win.group.addSubview_(win.chromeViews[i]);
  }
  win._chromeShow = [false, false, false];
}
function hideChrome(win) {
  if (!win || !win.chromeViews) return;
  for (var i = 0; i < win.chromeViews.length; i++) {
    if (win._chromeShow && win._chromeShow[i]) {
      win._chromeShow[i] = false;
      setHidden(win.chromeViews[i], true);
    }
  }
}
function controlCenter(f, index) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var midX = f[0] + f[2] / 2;
  if (index === 1) return [clamp(f[0] + f[2] - 16, 16, w - 16), clamp(f[1] + 18, 16, h - 16)];
  if (index === 2) return [clamp(midX, 46, w - 46), Math.max(17, f[1] - 13)];
  if (isLandscape()) return [Math.min(w - 21, f[0] + f[2] + 23), clamp(f[1] + f[3] / 2, 82, h - 82)];
  return [clamp(midX, 86, w - 86), Math.min(h - 23, f[1] + f[3] + 25)];
}
function updateChrome(win, mode, from, duration) {
  if (!win || !holder || !active || win.closing) return;
  ensureChrome(win);
  var show = [mode === "normal", mode === "mini", mode === "mini"];
  for (var i = 0; i < win.chromeViews.length; i++) {
    var v = win.chromeViews[i];
    if (!v) continue;
    if (show[i]) {
      if (i === 0 && win.handleVertical !== isLandscape()) {
        win.handleVertical = isLandscape();
        v.setTransform_(win.handleVertical ? [0, 1, -1, 0, 0, 0] : [1, 0, 0, 1, 0, 0]);
      }
      var center = controlCenter(win.frame, i);
      v.setCenter_(center);
      if (from) animatePosition(v.layer(), controlCenter(from, i), center, duration);
    }
    if (win._chromeShow[i] !== show[i]) {
      win._chromeShow[i] = show[i];
      setHidden(v, !show[i]);
      if (show[i]) fadeIn(v, 0.18);
    }
  }
}
function removeChrome(win) {
  if (!win || !win.chromeViews) return;
  for (var i = 0; i < win.chromeViews.length; i++) removeView(win.chromeViews[i]);
  win.chromeViews = null;
  win._chromeShow = null;
  win.handle = null; win.miniClose = null; win.miniBar = null;
}

// ---------------- 贴边耳朵 ----------------
function ensureEar(win) {
  if (win.earView) return;
  var ear = uiView([0, 0, 32, 64], rgb(0.12, 0.12, 0.15, 0.90), 16);
  if (!ear) return;
  safe("earSetup", function () { ear.setUserInteractionEnabled_(true); });
  var iv = safe("earIV", function () {
    var v = C("UIImageView").alloc().initWithFrame_([3, 6, 26, 26]);
    v.setContentMode_(1);
    v.setUserInteractionEnabled_(false);
    return v;
  });
  if (iv) ear.addSubview_(iv);
  var arrow = uiLabel([0, 34, 32, 22], "‹", 18, white(0.9), 1);
  if (arrow) ear.addSubview_(arrow);
  addGesture("UITapGestureRecognizer", "meizu.ear.tap." + win.id, ear);
  addGesture("UIPanGestureRecognizer", "meizu.ear.pan." + win.id, ear);
  holder.addSubview_(ear);
  win.earView = ear;
  win.earIcon = iv;
  win.earArrow = arrow;
}
function showEar(win) {
  if (!holder) return;
  ensureEar(win);
  if (!win.earView) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var ew = 32, eh = 64;
  var side = win.dockSide || "right";
  var y = win.miniPos ? win.miniPos[1] : Math.round(h * 0.6);
  y = clamp(y, 36, h - eh - 46);
  var x = side === "left" ? 0 : w - ew;
  safe("earFrame", function () { win.earView.setTransform_([1, 0, 0, 1, 0, 0]); win.earView.setFrame_([x, y, ew, eh]); });
  if (win.earArrow) safe("earArrow", function () { win.earArrow.setText_(side === "left" ? "›" : "‹"); });
  if (win.earIcon) {
    var img = iconFor(win.bundle);
    if (img) safe("earImg", function () { win.earIcon.setImage_(img); });
  }
  setHidden(win.earView, false);
  popIn(win.earView, 0.7);
}

// ---------------- 外部遮罩 / 模式切换 ----------------
function updateOutside() {
  if (!outsideView) return;
  var anyNormal = false;
  for (var i = 0; i < windows.length; i++) if (windows[i].mode === "normal" && !windows[i].closing) anyNormal = true;
  var pref = String(P("outsideTap", "单击关闭"));
  var show = active && anyNormal && pref !== "不关闭";
  setHidden(outsideView, !show);
}
function setMode(win, mode, animate) {
  if (!holder || !win || win.closing || windows.indexOf(win) < 0) return;
  if (mode === "full") { openAppFull(win); return; }
  var oldMode = win.mode;
  win.handlePan = win.miniDrag = win.earPan = null;
  win.mode = mode;
  if (mode !== "normal") releaseKeyboard(win);
  if (oldMode === "docked" && win.earView) setHidden(win.earView, true);
  var target;
  if (mode === "docked") {
    var sc = screenRect(), sz = miniSizeFor(win);
    win.miniSide = win.dockSide || win.miniSide;
    win.miniPos = [win.miniSide === "left" ? 10 : sc[2] - sz[0] - 10, win.frame[1]];
    target = dockFrame(win);
  } else {
    target = targetFrame(win, mode);
    if (oldMode !== mode) bringFront(win.group);
  }
  if (animate) animateWin(win, target, null, mode === "docked" ? 0.28 : 0.42);
  else {
    stopAnim(win);
    applyFrame(win, target, mode);
    updateChrome(win, mode);
  }
  if (mode === "docked") showEar(win);
  if (mode === "normal") {
    if (oldMode !== "normal") lastDisplay = null;
    if (!lastDisplay) observeDisplay();
    ensureKeyboardLock(win);
  }
  updateOutside();
  orderOverlays();
}
function resizeMini(win) {
  if (win.mode !== "mini" || win.closing || win.miniDrag) return;
  var old = win.frame, size = miniSizeFor(win);
  if (Math.abs(old[2] - size[0]) < 0.1 && Math.abs(old[3] - size[1]) < 0.1) return;
  // 贴近哪一边就固定哪一边，避免改尺寸时横向漂移。
  var right = centerOf(old)[0] > screenRect()[2] / 2;
  win.miniPos = [old[0] + (right ? old[2] - size[0] : 0), old[1]];
  setMode(win, "mini", true);
}
function bringWindowToFront(win) {
  if (!win || windows.indexOf(win) < 0) return;
  windows = windows.filter(function (x) { return x !== win; });
  windows.push(win);
  if (win.mode !== "docked") bringFront(win.group);
  orderOverlays();
}

// ---------------- 打开应用（presenter 托管） ----------------
function sceneOf(bundle) {
  return safe("sceneOf", function () {
    var usual = C("FBSceneManager").sharedInstance().sceneWithIdentifier_("sceneID:" + bundle + "-default");
    if (usual && usual.isValid()) return usual;
    var app = C("UIApplication").sharedApplication();
    var handles = app.sceneManager().externalApplicationSceneHandlesForBundleIdentifiers_([bundle]);
    var arr = toArray(handles);
    for (var i = 0; i < arr.length; i++) {
      var sc = arr[i].sceneIfExists();
      if (sc && sc.isValid()) return sc;
    }
    return null;
  }, null);
}
// 只维护正在托管的场景。系统发来的其他设置（尤其方向、尺寸）原样保留。
function activeSettings(settings) {
  if (!settings) return null;
  var background = settings.respondsToSelector_("isForeground") && !settings.isForeground();
  var occluded = settings.respondsToSelector_("isOccluded") && settings.isOccluded();
  var deactivated = settings.respondsToSelector_("deactivationReasons") && Number(settings.deactivationReasons()) !== 0;
  if (!background && !occluded && !deactivated) return null;
  var copy = settings.mutableCopy();
  if (!copy) return null;
  if (copy.respondsToSelector_("setForeground:")) copy.setForeground_(true);
  if (copy.respondsToSelector_("setOccluded:")) copy.setOccluded_(false);
  if (copy.respondsToSelector_("setDeactivationReasons:")) copy.setDeactivationReasons_(0);
  return copy;
}
function maintainScene(win) {
  return safe("maintainScene", function () {
    var settings = win.scene.settings();
    var next = activeSettings(settings);
    if (next) {
      if (settings.respondsToSelector_("isForeground") && !settings.isForeground()) win.forward = true;
      win.scene.updateSettings_withTransitionContext_(next, null);
    }
    return settings;
  });
}
function releaseScene(win) {
  if (!win.forward || !win.scene || frontBundle() === win.bundle) return;
  safe("releaseScene", function () {
    if (!win.scene.isValid()) return;
    var settings = win.scene.settings().mutableCopy();
    settings.setForeground_(false);
    win.scene.updateSettings_withTransitionContext_(settings, null);
  });
}
// 在系统提交后台设置前保住原画面，避免等到下一次轮询才拉起。
// jinsb 的 orig 只替换传入的参数，保留原生 transitionContext 和 completion block。
safe("sceneHook", function () {
  hook("FBScene", "updateSettings:withTransitionContext:completion:", function (scene, orig, settings) {
    if (!active || !windows.length || !settings) return orig();
    var patch = safe("hostedSettings", function () {
      for (var i = 0; i < windows.length; i++) {
        var win = windows[i];
        if (win.closing || !scene.isEqual_(win.scene)) continue;
        if (isLockScreen()) return null;
        var next = activeSettings(settings);
        if (next && settings.respondsToSelector_("isForeground") && !settings.isForeground()) win.forward = true;
        return next;
      }
      return null;
    }, null);
    return patch ? orig(patch) : orig();
  });
});

function frontBundle() {
  return safe("frontBundle", function () {
    var app = appObj();
    if (!app || !app.respondsToSelector_("_accessibilityFrontMostApplication")) return null;
    var front = app.call("_accessibilityFrontMostApplication");
    var id = front && front.bundleIdentifier();
    return id && String(id) !== "com.apple.springboard" ? String(id) : null;
  }, null);
}
function switcherVisible() {
  return safe("switcher", function () {
    var S = C("SBMainSwitcherViewController");
    var controller = S && S.respondsToSelector_("sharedInstance") && S.sharedInstance();
    return !!(controller && controller.respondsToSelector_("isMainSwitcherVisible") && controller.isMainSwitcherVisible());
  }, false);
}
function observeDisplay() {
  if (!active || (!windows.length && !Object.keys(pendingOpens).length) || isLockScreen()) {
    lastDisplay = null;
    return;
  }
  var home = isHomeScreen(), switcher = switcherVisible();
  var front = home || switcher ? null : frontBundle();
  var prev = lastDisplay;
  // 切 App 的过渡帧可能暂时没有 front，不能据此推断用户已回桌面。
  lastDisplay = { home: home, switcher: switcher, bundle: front || (!home && !switcher && prev ? prev.bundle : null) };
  if (!prev || !((!prev.home && home) || (!prev.switcher && switcher) ||
      (prev.bundle && front && prev.bundle !== front))) return;
  hideFan(); hideMorePanel(); hideMenu();
  outsideLastTap = 0;
  Object.keys(pendingOpens).forEach(function (id) { pendingOpens[id].mode = "mini"; });
  for (var i = 0; i < windows.length; i++) {
    var win = windows[i];
    if (win.mode === "normal" && !win.closing) setMode(win, "mini", true);
  }
}
safe("frontHook", function () {
  var app = appObj();
  if (!app || !app.respondsToSelector_("frontDisplayDidChange:")) return;
  hook("SpringBoard", "frontDisplayDidChange:", function (self, orig) {
    var result = orig();
    if (active) after(0.02, function () {
      if (!active) return;
      if (lastDisplay) observeDisplay();
      refreshCornerVisibility();
    });
    return result;
  });
});
function releaseKeyboard(win) {
  if (win.keyboardLock) safe("unlockKeyboard", function () { win.keyboardLock.invalidate(); });
  win.keyboardLock = null;
  win.lockTries = 0;
}
function lockKeyboardForScene(scene) {
  if (!scene) return null;
  var lock = null;
  safe("lockKeyboard", function () {
    var app = C("UIApplication").sharedApplication();
    if (!app.respondsToSelector_("keyboardFocusController")) return;
    var focus = app.keyboardFocusController();
    var targetCls = C("SBKeyboardFocusTarget");
    var reasonCls = C("SBKeyboardFocusLockReason");
    if (!focus || !targetCls || !reasonCls) { noteErr("lockKeyboardCls", "missing class"); return; }
    var target = targetCls.call("targetForFBScene:", scene);
    if (!target) return;
    if (!focus.call("respondsToSelector:", "deferFromSBWindowScene:toTarget:lockReason:")) { noteErr("lockKeyboardSel", "missing selector"); return; }
    var hostSc = hostScene();
    var reason = reasonCls.transientOverlayOwningKeyboard();
    if (!hostSc || !reason) return;
    lock = focus.call("deferFromSBWindowScene:toTarget:lockReason:", hostSc, target, reason);
    if (lock) whenGone(lock, "invalidate", 0);
  });
  return lock;
}
function ensureKeyboardLock(win) {
  if (!win || win.closing || win.mode !== "normal" || !win.scene || win.keyboardLock) return;
  if ((win.lockTries || 0) > 12) return;
  win.lockTries = (win.lockTries || 0) + 1;
  var lock = lockKeyboardForScene(win.scene);
  if (lock) {
    win.keyboardLock = lock;
    log("[魅族小窗] 键盘焦点已锁定 " + appDisplayName(win.bundle));
  }
}
function launchAppFull(bundle) {
  var ok = false;
  try {
    var svc = C("FBSOpenApplicationService");
    var O = C("FBSOpenApplicationOptions");
    var svcObj = svc ? svc.serviceWithDefaultShellEndpoint() : null;
    var opts = (O && O.respondsToSelector_("optionsWithDictionary:")) ? O.optionsWithDictionary_({}) : null;
    if (svcObj && opts && svcObj.respondsToSelector_("openApplication:withOptions:completion:")) {
      svcObj.call("openApplication:withOptions:completion:", bundle, opts, null);
      ok = true;
    }
  } catch (e) { noteErr("launchFBS", e); }
  if (!ok) {
    try {
      var app = C("UIApplication").sharedApplication();
      if (app.respondsToSelector_("launchApplicationWithIdentifier:suspended:")) {
        var launched = app.launchApplicationWithIdentifier_suspended_(bundle, false);
        ok = launched !== false && launched !== 0;
      }
    } catch (e) { noteErr("launchFull", e); }
  }
  log("[魅族小窗] 全屏打开 " + appDisplayName(bundle) + (ok ? "" : "（启动调用失败）"));
  return ok;
}
function openAppFull(win) {
  if (!win || windows.indexOf(win) < 0) return;
  var bundle = win.bundle;
  vibrate(1);
  if (launchAppFull(bundle)) closeWin(win, true);
  else {
    animateWin(win, targetFrame(win, win.mode));
    toast("无法全屏打开 " + appDisplayName(bundle));
  }
}
function openAppInWindow(bundle, mode, origin) {
  if (!active || !holder || !bundle) return;
  bundle = String(bundle);
  if (bundle === "com.apple.springboard") return;
  for (var i = 0; i < windows.length; i++) {
    if (windows[i].bundle === bundle) {
      var exist = windows[i];
      if (exist.closing) { closeWin(exist); break; }
      bringWindowToFront(exist);
      if (exist.mode !== "normal") setMode(exist, "normal", true);
      return;
    }
  }
  if (pendingOpens[bundle]) return;
  var scene = sceneOf(bundle);
  if (scene) { createWin(bundle, scene, mode || "normal", origin); return; }
  var request = { mode: mode || "normal" };
  pendingOpens[bundle] = request;
  if (!lastDisplay) observeDisplay();
  var launched = false;
  try {
    C("UIApplication").sharedApplication().launchApplicationWithIdentifier_suspended_(bundle, true);
    launched = true;
  } catch (e) { noteErr("launchApp", e); }
  if (!launched) { delete pendingOpens[bundle]; toast("无法启动应用"); return; }
  var tries = 0;
  function poll() {
    if (!active || pendingOpens[bundle] !== request) return;
    tries++;
    var scn = sceneOf(bundle);
    if (scn) { delete pendingOpens[bundle]; createWin(bundle, scn, request.mode, origin); return; }
    if (tries < 22) { after(0.3, poll); return; }
    delete pendingOpens[bundle];
    log("[魅族小窗] 打开失败（未找到场景）: " + bundle);
    toast("无法打开 " + appDisplayName(bundle));
  }
  after(0.35, poll);
}
function stopPresenter(presenter) {
  if (!presenter) return;
  safe("deactivate", function () { presenter.deactivate(); });
  safe("invalidate", function () { presenter.invalidate(); });
}
function attachScene(win, scene) {
  var next = { bundle: win.bundle, scene: scene, forward: false };
  maintainScene(next);
  var presenter = safe("createPresenter", function () {
    return scene.uiPresentationManager().call("createPresenterWithIdentifier:",
      "com.wubarlynn.meizu." + win.id + "." + (++win.presenterSeq));
  }, null);
  var pview = presenter && safe("presentationView", function () {
    presenter.activate();
    return presenter.presentationView();
  }, null);
  if (!pview) {
    stopPresenter(presenter);
    releaseScene(next);
    return false;
  }
  safe("presentContext", function () {
    if (!pview.respondsToSelector_("setCurrentPresentationContext:")) return;
    var ctx = presenter.presentationContext().mutableCopy();
    if (ctx.respondsToSelector_("setAppearanceStyle:")) ctx.setAppearanceStyle_(2);
    if (ctx.respondsToSelector_("setBackgroundColorWhileNotHosting:")) ctx.setBackgroundColorWhileNotHosting_(clearColor());
    pview.setCurrentPresentationContext_(ctx);
  });
  var sz = sceneSize(scene);
  setFrameSafe(pview, [0, 0, sz[0], sz[1]]);
  win.box.addSubview_(pview);
  if (win.miniOverlay) win.box.bringSubviewToFront_(win.miniOverlay);
  // 仅在旧场景确实失效且新视图已就绪时交接，不因模式或前台变化重建。
  if (win.presenter) {
    releaseKeyboard(win);
    removeView(win.pview);
    stopPresenter(win.presenter);
  }
  win.scene = scene;
  win.forward = next.forward;
  win.pview = pview;
  win.presenter = presenter;
  return true;
}
function createWin(bundle, scene, initialMode, origin) {
  try {
    if (!holder || !active) return;
    var sz = sceneSize(scene);
    var box = uiView([0, 0, sz[0], sz[1]], clearColor(), 0);
    var group = uiView([0, 0, sz[0], sz[1]], null, 0);
    if (!box || !group) return;
    group.addSubview_(box);
    box.setClipsToBounds_(true);
    var winId = nextWinId++;
    var win = {
      id: winId, bundle: bundle, sceneSize: sz, aspect: sz[1] / sz[0], box: box, group: group,
      miniOverlay: null, mode: initialMode === "mini" ? "mini" : "normal", frame: [0, 0, 0, 0], miniPos: null,
      miniSide: "right", sizeKey: null, earView: null, dockSide: null, chromeViews: null,
      motionUntil: 0, presenterSeq: 0, justLongPressedAt: 0, handlePan: null, miniDrag: null
    };
    if (!attachScene(win, scene)) {
      log("[魅族小窗] 无法托管场景: " + bundle);
      return;
    }
    // 迷你窗触控层：盖住缩略画面，接管单击 / 拖动 / 长按
    var ov = uiView([0, 0, sz[0], sz[1]], null, 0);
    if (ov) {
      safe("miniOverlayUI", function () {
        ov.setBackgroundColor_(clearColor());
        ov.setUserInteractionEnabled_(true);
        ov.setHidden_(true);
      });
      addGesture("UITapGestureRecognizer", "meizu.mini.tap." + winId, ov);
      addGesture("UIPanGestureRecognizer", "meizu.mini.drag." + winId, ov);
      addGesture("UILongPressGestureRecognizer", "meizu.mini.long." + winId, ov, function (g) {
        safe("longCfg", function () { g.setMinimumPressDuration_(0.45); });
      });
      box.addSubview_(ov);
      win.miniOverlay = ov;
    }
    var maxWins = clamp(Math.round(Number(P("maxWindows", 2))) || 2, 1, 3);
    while (windows.length >= maxWins) closeWin(windows[0]);
    var finalFrame = targetFrame(win, win.mode);
    var startW = origin ? Math.min(46, 90 / win.aspect) : finalFrame[2] * 0.72;
    var startFrame = centeredFrame(origin || centerOf(finalFrame), startW, startW * win.aspect);
    windows.push(win);
    animateWin(win, finalFrame, startFrame);
    if (!lastDisplay) observeDisplay();
    ensureKeyboardLock(win);
    updateOutside();
    orderOverlays();
    log("[魅族小窗] 打开 " + appDisplayName(bundle) + " (" + win.mode + ")");
  } catch (e) {
    if (win && windows.indexOf(win) >= 0) closeWin(win);
    else if (win) { removeView(win.group); stopPresenter(win.presenter); releaseScene(win); }
    noteErr("createWin", e);
  }
}
function dismissWin(win) {
  if (!win || win.closing || windows.indexOf(win) < 0) return;
  win.closing = true;
  var from = visibleFrame(win);
  releaseKeyboard(win);
  hideChrome(win);
  updateOutside();
  withTransaction(function () {
    stopAnim(win);
    var layer = win.box.layer();
    applyFrame(win, from, win.mode);
    win.group.setUserInteractionEnabled_(false);
    win.box.setAlpha_(0);
    animateScale(layer, win.scale, win.scale * 0.83, 0.18);
    animateProperty(layer, "meizu.fade", "opacity", 1, 0, 0.16, false);
  });
  after(0.18, function () { closeWin(win); });
}
function closeWin(win, handoff) {
  if (!win || windows.indexOf(win) < 0) return;
  // 先注销，避免清理时的后台更新被当成需要保护的托管场景。
  windows = windows.filter(function (x) { return x !== win; });
  if (!windows.length && !Object.keys(pendingOpens).length) lastDisplay = null;
  stopAnim(win);
  releaseKeyboard(win);
  removeChrome(win);
  removeView(win.earView);
  removeView(win.group);
  stopPresenter(win.presenter);
  if (!handoff) releaseScene(win);
  if (menuState && menuState.win === win) hideMenu();
  updateOutside();
  orderOverlays();
  log("[魅族小窗] 已关闭 " + appDisplayName(win.bundle));
}
function closeAllWins() {
  var copy = windows.slice();
  for (var i = 0; i < copy.length; i++) closeWin(copy[i]);
}

// ---------------- 应用列表（“更多”面板） ----------------
function getAllApps() {
  if (allAppsCache) return allAppsCache;
  var res = [], seen = {};
  safe("list1", function () {
    var WS = C("LSApplicationWorkspace");
    if (!WS) return;
    var ws = WS.defaultWorkspace();
    var list = toArray(ws.allInstalledApplications());
    for (var i = 0; i < list.length; i++) {
      try {
        var p = list[i];
        var type = safe("appType", function () { return String(p.applicationType()); }, "");
        if (type && type !== "User") continue;
        var id = safe("appId", function () { return String(p.applicationIdentifier()); }, "");
        if (!id || id === "null" || id === "undefined" || id === "com.apple.springboard" || seen[id]) continue;
        var nm = safe("appName", function () { return String(p.localizedName()); }, id);
        if (!nm || nm === "null" || nm === "undefined") nm = id;
        seen[id] = true;
        res.push({ id: id, name: nm });
      } catch (e) {}
    }
  });
  if (!res.length) {
    safe("list0", function () {
      var ctrl = C("SBApplicationController");
      if (!ctrl) return;
      var list = toArray(ctrl.sharedInstance().allApplications());
      for (var i = 0; i < list.length; i++) {
        try {
          var a = list[i];
          var hidden = safe("appHidden", function () { return !!a.hasHiddenTag(); }, true);
          var internal = safe("appInternal", function () { return !!a.isInternalApplication(); }, false);
          var uninst = safe("appUninst", function () { return !!a.isUninstalled(); }, false);
          if (hidden || internal || uninst) continue;
          var id = safe("appId0", function () { return String(a.bundleIdentifier()); }, "");
          if (!id || id === "null" || id === "undefined" || id === "com.apple.springboard" || seen[id]) continue;
          var nm = safe("appName0", function () { return String(a.displayName()); }, id);
          if (!nm || nm === "null" || nm === "undefined") nm = id;
          seen[id] = true;
          res.push({ id: id, name: nm });
        } catch (e) {}
      }
    });
  }
  res.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  allAppsCache = res;
  safe("listLog", function () { log("[魅族小窗] 应用列表 " + res.length + " 个"); });
  return res;
}
function renderMorePanel() {
  if (!moreState) return;
  var s = moreState;
  var subs = toArray(s.card.subviews());
  for (var i = 0; i < subs.length; i++) removeView(subs[i]);
  s.cells = [];
  s.closeRect = null; s.prevRect = null; s.nextRect = null;
  var r = s.cardRect;
  var cx = r[0], cy = r[1], cw = r[2], ch = r[3];
  var title = uiLabel([18, 12, cw - 100, 26], "选择应用", 17, white(0.96), 0);
  if (title) s.card.addSubview_(title);
  var closeV = uiView([cw - 48, 10, 36, 30], white(0.14), 13);
  if (closeV) {
    closeV.setUserInteractionEnabled_(false);
    closeV.addSubview_(uiLabel([0, 0, 36, 30], "×", 19, white(0.9), 1));
    s.card.addSubview_(closeV);
    s.closeRect = [cx + cw - 48, cy + 10, 36, 30];
  }
  var total = s.apps.length;
  var pageSize = s.pageSize;
  var pages = Math.max(1, Math.ceil(total / pageSize));
  if (s.page >= pages) s.page = pages - 1;
  if (s.page < 0) s.page = 0;
  var cols = 4, rows = s.rows || 4;
  var margin = 12;
  var gridW = cw - margin * 2;
  var cellW = gridW / cols;
  var startY = 50;
  var cellH = Math.min(92, (ch - startY - 50) / rows);
  var iconSz = Math.min(54, cellH - 24, cellW - 22);
  if (iconSz < 22) iconSz = 22;
  var startIdx = s.page * pageSize;
  for (var k = 0; k < pageSize; k++) {
    var idx = startIdx + k;
    if (idx >= total) break;
    var app = s.apps[idx];
    var col = k % cols, row = Math.floor(k / cols);
    var x = cx + margin + col * cellW;
    var y = cy + startY + row * cellH;
    var cell = uiView([margin + col * cellW, startY + row * cellH, cellW, cellH], null, 0);
    if (!cell) continue;
    safe("cellUI", function () { cell.setUserInteractionEnabled_(false); });
    var tile = makeAppTile(app.id, iconSz);
    if (tile) {
      setFrameSafe(tile, [(cellW - iconSz) / 2, 4, iconSz, iconSz]);
      safe("cellAdd", function () { cell.addSubview_(tile); });
    }
    var nm = app.name.length > 8 ? app.name.substring(0, 8) : app.name;
    var lb = uiLabel([3, iconSz + 6, cellW - 6, 15], nm, 11, white(0.86), 1);
    if (lb) cell.addSubview_(lb);
    s.card.addSubview_(cell);
    s.cells.push({ id: app.id, name: app.name, rect: [x, y, cellW, cellH] });
  }
  if (!total) {
    var empty = uiLabel([10, 110, cw - 20, 24], "没有读取到已安装应用", 14, white(0.7), 1);
    if (empty) s.card.addSubview_(empty);
  }
  if (pages > 1) {
    var by = ch - 42;
    var prevV = uiView([14, by, 64, 32], white(0.14), 14);
    var nextV = uiView([cw - 78, by, 64, 32], white(0.14), 14);
    if (prevV) {
      prevV.setUserInteractionEnabled_(false);
      prevV.addSubview_(uiLabel([0, 0, 64, 32], "‹ 上页", 13, white(0.92), 1));
      s.card.addSubview_(prevV);
      s.prevRect = [cx + 14, cy + by, 64, 32];
    }
    if (nextV) {
      nextV.setUserInteractionEnabled_(false);
      nextV.addSubview_(uiLabel([0, 0, 64, 32], "下页 ›", 13, white(0.92), 1));
      s.card.addSubview_(nextV);
      s.nextRect = [cx + cw - 78, cy + by, 64, 32];
    }
    var pg = uiLabel([(cw - 120) / 2, by, 120, 32], (s.page + 1) + " / " + pages, 13, white(0.86), 1);
    if (pg) s.card.addSubview_(pg);
  }
}
function openMorePanel() {
  if (!active || !holder) return;
  hideFan(); hideMenu();
  var apps = getAllApps();
  var sc = screenRect(), w = sc[2], h = sc[3];
  var overlay = uiView([0, 0, w, h], black(0.42), 0);
  if (!overlay) return;
  safe("moreOverlayUI", function () { overlay.setUserInteractionEnabled_(true); });
  addGesture("UITapGestureRecognizer", "meizu.more", overlay);
  var cw = Math.min(w - 24, 366);
  var ch = Math.min(h - 48, 556);
  var cx = Math.round((w - cw) / 2);
  var cy = Math.round((h - ch) / 2);
  var card = uiView([cx, cy, cw, ch], rgb(0.11, 0.11, 0.14, 0.97), 28);
  if (!card) { removeView(overlay); return; }
  safe("cardUI", function () { card.setUserInteractionEnabled_(false); });
  overlay.addSubview_(card);
  var rows = ch < 380 ? 2 : 4;
  moreState = {
    overlay: overlay, card: card, apps: apps, page: 0, rows: rows, pageSize: 4 * rows,
    cells: [], closeRect: null, prevRect: null, nextRect: null,
    cardRect: [cx, cy, cw, ch]
  };
  renderMorePanel();
  holder.addSubview_(overlay);
  bringFront(overlay);
  orderOverlays();
  popIn(card, 0.88);
  fadeIn(overlay, 0.16);
  log("[魅族小窗] 打开应用列表");
}
function hideMorePanel() {
  if (!moreState) return;
  removeView(moreState.overlay);
  moreState = null;
}

// ---------------- 扇形快捷菜单 ----------------
function fanAppsList() {
  var raw = String(P("fanApps", "com.tencent.xin,com.tencent.mqq,com.delicloud.app.smartoffice,com.xiaojukeji.didi,com.xingin.discover"));
  var parts = raw.split(/[,\s，;；]+/);
  var out = [], seen = {};
  for (var i = 0; i < parts.length; i++) {
    var b = parts[i].trim();
    if (!b || seen[b]) continue;
    seen[b] = true;
    out.push({ bundle: b, name: appDisplayName(b), more: false });
    if (out.length >= 6) break;
  }
  out.push({ bundle: "", name: "更多", more: true });
  return out;
}
function buildFan(side, touchY, axis) {
  var isSide = axis === "side";
  var sc = screenRect(), w = sc[2], h = sc[3];
  var items = fanAppsList();
  var n = items.length;
  var overlay = uiView([0, 0, w, h], black(0.16), 0);
  if (!overlay) return;
  safe("fanUI", function () { overlay.setUserInteractionEnabled_(true); });
  addGesture("UITapGestureRecognizer", "meizu.fan", overlay);
  var group = uiView([0, 0, w, h], null, 0);
  if (!group) return null;
  group.setUserInteractionEnabled_(false);
  overlay.addSubview_(group);
  var cells = [];
  var R, pivotX, pivotY, label, maxAng = 0;
  if (!isSide) {
    R = Math.min(220, Math.max(140, Math.min(w, h) * 0.55));
    var angTop = 88, angBottom = 10;
    pivotX = side === "left" ? 18 : w - 18;
    pivotY = h - 18;
    var labelY = h - 258;
    label = uiLabel([side === "left" ? 16 : w - 196, labelY, 180, 22], "", 14, white(0.95), side === "left" ? 0 : 2);
    if (label) overlay.addSubview_(label);
    for (var i = 0; i < n; i++) {
      var ang = n <= 1 ? 50 : angTop - (i * (angTop - angBottom) / (n - 1));
      var rad = ang * Math.PI / 180;
      var cxp = pivotX + (side === "left" ? 1 : -1) * R * Math.cos(rad);
      var cyp = pivotY - R * Math.sin(rad);
      addFanTile(group, items[i], cxp, cyp, cells);
    }
  } else {
    R = Math.min(210, Math.max(140, Math.min(w, h) * 0.48));
    maxAng = h < 500 ? 55 : 72;
    var margin = R * Math.sin(maxAng * Math.PI / 180) + 28;
    var py = touchY;
    if (!(py > 0)) py = h * 0.68;
    py = clamp(py, margin, h - margin);
    pivotX = side === "left" ? 0 : w;
    pivotY = py;
    var ly = pivotY - R * Math.sin(maxAng * Math.PI / 180) - 26;
    if (ly < 16) ly = 16;
    label = uiLabel([side === "left" ? 12 : w - 192, ly, 180, 22], "", 14, white(0.95), side === "left" ? 0 : 2);
    if (label) overlay.addSubview_(label);
    for (var j = 0; j < n; j++) {
      var ang2 = n <= 1 ? 0 : (-maxAng + (j * (2 * maxAng) / (n - 1)));
      var rad2 = ang2 * Math.PI / 180;
      var dx = R * Math.cos(rad2);
      var cxp2 = side === "left" ? (pivotX + dx) : (pivotX - dx);
      var cyp2 = pivotY + R * Math.sin(rad2);
      addFanTile(group, items[j], cxp2, cyp2, cells);
    }
  }
  if (!cells.length) return null;
  return { overlay: overlay, group: group, side: side, cells: cells, selected: -1, pivot: [pivotX, pivotY],
    label: label, axis: isSide ? "side" : "corner", maxAng: maxAng };
}
function warmCornerFans() {
  warmingFans = false;
  if (!active || !holder || fanState || cornerPan || activeDrags) return;
  for (var i = 0; i < cornerHits.length; i++) {
    var hit = cornerHits[i], side = hit.side === "L" ? "left" : "right";
    if (hit.visible && !cornerFans[side]) cornerFans[side] = buildFan(side, null, "corner");
  }
}
function showFan(side, touchY, axis, tracking) {
  if (!holder || !active) return;
  if (fanState) hideFan();
  side = (side === "L" || side === "left") ? "left" : "right";
  var st = axis === "side" ? buildFan(side, touchY, axis) : cornerFans[side];
  if (!st && axis !== "side") st = cornerFans[side] = buildFan(side, null, "corner");
  if (!st) return;
  fanState = st;
  lastMotionAt = Date.now();
  // 滑选时继续由起始热区接收手势，点按呼出时才由遮罩接收点击。
  st.overlay.setUserInteractionEnabled_(!tracking);
  holder.addSubview_(st.overlay);
  safe("fanIntro", function () {
    var mid = centerOf(screenRect()), pivot = st.pivot;
    var start = [mid[0] + (pivot[0] - mid[0]) * 0.34, mid[1] + (pivot[1] - mid[1]) * 0.34];
    animatePosition(st.group.layer(), start, mid, 0.28);
    animateScale(st.group.layer(), 0.66, 1, 0.28);
    fadeIn(st.overlay, 0.1);
  });
}
function addFanTile(overlay, item, cxp, cyp, cells) {
  var sz = 50;
  var tile;
  if (item.more) {
    tile = uiView([0, 0, sz, sz], rgb(0.16, 0.16, 0.19, 0.95), sz / 2);
    if (tile) {
      tile.setUserInteractionEnabled_(false);
      tile.addSubview_(uiLabel([0, 0, sz, sz], "更多", 13, white(0.95), 1));
    }
  } else {
    tile = makeRoundIcon(item.bundle, sz);
  }
  if (!tile) return;
  safe("fanTile", function () { tile.setUserInteractionEnabled_(false); });
  setFrameSafe(tile, [Math.round(cxp - sz / 2), Math.round(cyp - sz / 2), sz, sz]);
  safe("fanAdd", function () { overlay.addSubview_(tile); });
  cells.push({ view: tile, item: item, center: [cxp, cyp], rect: [cxp - sz / 2, cyp - sz / 2, sz, sz] });
}
function hideFan() {
  cornerPan = null;
  var st = fanState;
  fanState = null;
  if (!st) return;
  removeView(st.overlay);
  if (st.axis !== "corner") return;
  var cell = st.cells[st.selected];
  st.selected = -1;
  if (cell) {
    cell.view.setTransform_([1, 0, 0, 1, 0, 0]);
    cell.view.layer().removeAnimationForKey_("meizu.scale");
  }
  if (st.label) st.label.setAlpha_(0);
}
function fanGesture(g) {
  if (g.state() !== 3 || !fanState) return;
  var st = fanState;
  var p = null;
  safe("fanLoc", function () { var v = g.locationInView_(st.overlay); if (v) p = [Number(v[0]), Number(v[1])]; });
  if (!p) return;
  for (var i = 0; i < st.cells.length; i++) {
    var c = st.cells[i];
    if (pointIn(c.rect, p[0], p[1])) {
      var item = c.item, center = c.center;
      hideFan();
      vibrate(1);
      if (item.more) openMorePanel();
      else openAppInWindow(item.bundle, "normal", center);
      return;
    }
  }
  hideFan();
}
function updateFanSelection(px, py) {
  var st = fanState;
  if (!st) return;
  var corner = st.axis === "corner";
  var dx = (px - st.pivot[0]) * (st.side === "left" ? 1 : -1);
  var dy = (py - st.pivot[1]) * (corner ? -1 : 1);
  var n = st.cells.length, idx = -1;
  if (n && dx * dx + dy * dy > 26 * 26) {
    var angle = Math.atan2(dy, dx) * 180 / Math.PI;
    var fraction = corner ? (88 - angle) / 78 : (angle + st.maxAng) / (2 * st.maxAng);
    var unit = clamp(fraction, 0, 1) * (n - 1);
    // 在相邻项的分界线留一点回差，防止手抖时反复切换和震动。
    idx = st.selected >= 0 && Math.abs(unit - st.selected) < 0.61 ? st.selected : Math.round(unit);
  }
  if (st.selected === idx) return;
  var prevIdx = st.selected;
  st.selected = idx;
  if (prevIdx >= 0 && st.cells[prevIdx] && st.cells[prevIdx].view) {
    var prev = st.cells[prevIdx].view;
    prev.setTransform_([1, 0, 0, 1, 0, 0]);
    animateScale(prev.layer(), 1.16, 1, 0.2);
  }
  if (idx >= 0 && st.cells[idx] && st.cells[idx].view) {
    var current = st.cells[idx].view;
    current.setTransform_([1.16, 0, 0, 1.16, 0, 0]);
    animateScale(current.layer(), 1, 1.16, 0.2);
  }
  if (st.label) {
    var txt = "";
    if (idx >= 0 && st.cells[idx]) txt = st.cells[idx].item.more ? "更多应用" : st.cells[idx].item.name;
    safe("fanLabel", function () { st.label.setText_(txt); st.label.setAlpha_(idx >= 0 ? 1 : 0); });
  }
  if (idx >= 0) vibrate(0);
}
function finishFan() {
  var cell = fanState && fanState.cells[fanState.selected];
  hideFan();
  if (!cell) return;
  vibrate(1);
  if (cell.item.more) openMorePanel();
  else openAppInWindow(cell.item.bundle, "normal", cell.center);
}
// 桌面单独处理。Began 只记录起点，等系统确认滑动后再挂载菜单。
function cornerGesture(side, g) {
  var state = Number(g.state());
  if (!active || !holder || !switchOn) return;
  if (state === 4 || state === 5) {
    if (cornerPan && cornerPan.side === side) hideFan();
    return;
  }
  if (state !== 1 && state !== 2 && state !== 3) return;
  if (cornerHits.some(function (hit) { return hit.side === side && !hit.visible; })) return;
  if (state === 1 || (state === 2 && !cornerPan)) {
    if (fanState) hideFan();
    var start = g.locationInView_(holder);
    cornerPan = { side: side, start: start, moved: state === 2 };
    if (state === 1) return;
  }
  var pan = cornerPan;
  if (!pan || pan.side !== side) return;
  var p = g.locationInView_(holder);
  if (!pan.moved && p && pan.start) {
    var dx = (p[0] - pan.start[0]) * (side === "L" ? 1 : -1);
    var dy = pan.start[1] - p[1];
    pan.moved = dx >= 6 || dy >= 6;
  }
  if (!pan.moved) {
    var t = panVector(g);
    pan.moved = (side === "L" ? t[0] : -t[0]) >= 10 || t[1] <= -10;
  }
  if (pan.moved && !fanState) showFan(side, null, "corner", true);
  if (fanState && p && (state !== 3 || p[0] || p[1])) updateFanSelection(p[0], p[1]);
  if (state === 3) finishFan();
}
function sideFanPan(g) {
  var state = Number(g.state());
  if (state === 4 || state === 5) {
    if (fanState && fanState.axis === "side") hideFan();
    return;
  }
  var p = g.locationInView_(holder);
  if (state === 1) showFan(sideBarSide(), p ? p[1] : null, "side", true);
  if (!fanState || fanState.axis !== "side") return;
  if (p) updateFanSelection(p[0], p[1]);
  if (state === 3) finishFan();
}
function sidebarGesture(kind, g) {
  if (kind === "pan") { sideFanPan(g); return; }
  if (g.state() !== 3) return;
  if (fanState) hideFan();
  else showFan(sideBarSide(), sideBarTopY() + 48, "side");
}
function outsideGesture(g) {
  if (g.state() !== 3) return;
  var pref = String(P("outsideTap", "单击关闭"));
  if (pref === "不关闭" || !windows.length) return;
  var top = null;
  for (var i = windows.length - 1; i >= 0; i--) {
    if (windows[i].mode === "normal" && !windows[i].closing) { top = windows[i]; break; }
  }
  if (!top) return;
  if (pref === "单击关闭") { dismissWin(top); return; }
  var now = Date.now();
  if (outsideLastTap && now - outsideLastTap < 380) { outsideLastTap = 0; dismissWin(top); }
  else outsideLastTap = now;
}
function panVector(g, velocity) {
  return safe("panVector", function () {
    var p = velocity ? g.velocityInView_(holder) : g.translationInView_(holder);
    return p ? [Number(p[0]) || 0, Number(p[1]) || 0] : [0, 0];
  }, [0, 0]);
}
function beginPan(win) {
  var start = visibleFrame(win);
  if (win.dragOrigin || win.motionUntil > Date.now()) {
    withTransaction(function () {
      stopAnim(win);
      applyFrame(win, start, win.mode);
      updateChrome(win, win.mode);
    });
  }
  win.dragOrigin = start;
  if (++activeDrags === 1) setDragRate(true);
  return start;
}
function trackFrame(win, f) {
  // 只写一次原生 transform。手柄、关闭按钮和内容随容器一起移动。
  var start = win.dragOrigin, anchor = win.groupCenter;
  var k = f[2] / start[2];
  var tx = f[0] - start[0] + (1 - k) * (start[0] - anchor[0]);
  var ty = f[1] - start[1] + (1 - k) * (start[1] - anchor[1]);
  win.group.setTransform_([k, 0, 0, k, tx, ty]);
  win.frame = f;
  lastMotionAt = Date.now();
}
function resisted(distance, limit) {
  return distance / (1 + Math.abs(distance) / limit);
}
function handleGesture(win, kind, g) {
  if (win.mode !== "normal" || win.closing) return;
  var state = g.state();
  if (kind === "tap") {
    if (state === 3) showWinMenu(win);
    return;
  }
  if (state === 1) win.handlePan = { start: beginPan(win) };
  var hp = win.handlePan;
  if (!hp) return;
  var t = panVector(g), dy = t[1];
  if (state === 1 || state === 2) {
    var c = centerOf(hp.start);
    var shift = resisted(dy, 148);
    var k = 1 + shift / (dy < 0 ? 640 : 1350);
    c[0] += resisted(t[0], 72) * 0.42;
    c[1] += shift * 0.6;
    trackFrame(win, centeredFrame(c, hp.start[2] * k, hp.start[3] * k));
    return;
  }
  win.handlePan = null;
  if (state === 3 && Math.abs(dy) >= 8 && Math.abs(dy) > Math.abs(t[0]) * 0.8) {
    var vy = panVector(g, true)[1];
    var projected = dy + clamp(vy * 0.055, -28, 28);
    if (dy < 0 && projected <= -18) {
      if (Math.abs(t[0]) > 24) {
        win.miniSide = t[0] < 0 ? "left" : "right";
        win.miniPos = null;
      }
      vibrate(1);
      setMode(win, "mini", true);
      return;
    }
    if (dy > 0 && projected >= 24) { openAppFull(win); return; }
  }
  animateWin(win, computeNormalFrame(win), null, 0.32);
}
function miniGesture(win, kind, g) {
  if (win.mode !== "mini" || win.closing) return;
  var state = g.state();
  if (kind === "tap" || kind === "bartap") {
    if (state !== 3 || win.miniDrag || (win.justLongPressedAt && Date.now() - win.justLongPressedAt < 450)) return;
    bringWindowToFront(win);
    vibrate(0);
    setMode(win, "normal", true);
    return;
  }
  if (kind === "long") {
    if (state === 1 && !win.miniDrag) {
      win.justLongPressedAt = Date.now();
      vibrate(2);
      showWinMenu(win);
    }
    return;
  }
  if (kind !== "drag") return;
  if (state === 1) {
    win.miniDrag = { start: beginPan(win) };
    if (windows.length > 1) bringWindowToFront(win);
  }
  var drag = win.miniDrag;
  if (!drag) return;
  if (state === 4 || state === 5) {
    win.miniDrag = null;
    animateWin(win, computeMiniFrame(win), null, 0.32);
    return;
  }
  var t = panVector(g), f = drag.start, sc = screenRect();
  var x = f[0] + t[0], y = f[1] + t[1];
  var edge = sc[2] - f[2];
  var bx = clamp(x, 0, edge), by = clamp(y, 28, sc[3] - f[3] - 36);
  trackFrame(win, [bx + resisted(x - bx, f[2] * 0.65), by + resisted(y - by, 60), f[2], f[3]]);
  if (state !== 3) return;
  win.miniDrag = null;
  var v = panVector(g, true);
  var vx = clamp(v[0] * 0.085, -96, 96), vy = clamp(v[1] * 0.085, -116, 116);
  var left = t[0] < -6 && (x <= 4 || (v[0] < -620 && x + vx <= 0));
  var right = t[0] > 6 && (x >= edge - 4 || (v[0] > 620 && x + vx >= edge));
  if (left || right) {
    win.dockSide = left ? "left" : "right";
    setMode(win, "docked", true);
    vibrate(1);
    return;
  }
  var size = miniSizeFor(win);
  win.miniPos = [x + vx + (f[2] - size[0]) / 2, y + vy + (f[3] - size[1]) / 2];
  var target = computeMiniFrame(win);
  win.miniSide = centerOf(target)[0] < sc[2] / 2 ? "left" : "right";
  animateWin(win, target, null, 0.32);
}
function earGesture(win, kind, g) {
  if (win.mode !== "docked" || win.closing) return;
  var state = g.state();
  if (kind === "tap") {
    if (state === 3) setMode(win, "mini", true);
    return;
  }
  if (state === 1) win.earPan = beginPan(win);
  if (!win.earPan) return;
  var dir = win.dockSide === "left" ? 1 : -1;
  var inward = panVector(g)[0] * dir;
  if (state === 1 || state === 2) {
    var f = win.earPan.slice();
    f[0] += dir * clamp(inward, 0, f[2] + 18);
    trackFrame(win, f);
    return;
  }
  win.earPan = null;
  if (state === 3 && (inward > 24 || (inward > 8 && panVector(g, true)[0] * dir > 340))) {
    setMode(win, "mini", true);
  } else animateWin(win, dockFrame(win), null, 0.28);
}
function moreGesture(g) {
  if (g.state() !== 3 || !moreState) return;
  var s = moreState;
  var p = null;
  safe("moreLoc", function () { var v = g.locationInView_(s.overlay); if (v) p = [Number(v[0]), Number(v[1])]; });
  if (!p) return;
  var x = p[0], y = p[1];
  if (s.closeRect && pointIn(s.closeRect, x, y)) { hideMorePanel(); return; }
  if (s.prevRect && pointIn(s.prevRect, x, y)) { s.page = Math.max(0, s.page - 1); renderMorePanel(); return; }
  if (s.nextRect && pointIn(s.nextRect, x, y)) { s.page = s.page + 1; renderMorePanel(); return; }
  for (var i = 0; i < s.cells.length; i++) {
    var c = s.cells[i];
    if (pointIn(c.rect, x, y)) {
      var center = [c.rect[0] + c.rect[2] / 2, c.rect[1] + c.rect[3] / 2];
      hideMorePanel();
      openAppInWindow(c.id, "normal", center);
      return;
    }
  }
  if (!pointIn(s.cardRect, x, y)) hideMorePanel();
}
function menuGesture(g) {
  if (g.state() !== 3 || !menuState) return;
  var s = menuState;
  var p = null;
  safe("menuLoc", function () { var v = g.locationInView_(s.overlay); if (v) p = [Number(v[0]), Number(v[1])]; });
  if (!p) return;
  var x = p[0], y = p[1];
  for (var i = 0; i < s.buttons.length; i++) {
    var b = s.buttons[i];
    if (!pointIn(b.rect, x, y)) continue;
    var win = s.win;
    hideMenu();
    if (!win || windows.indexOf(win) < 0) return;
    if (b.action === "size") {
      win.sizeKey = b.value;
      if (win.mode === "mini") {
        resizeMini(win);
      } else {
        toast("迷你窗尺寸：" + b.value);
      }
    } else if (b.action === "mini") setMode(win, "mini", true);
    else if (b.action === "full") openAppFull(win);
    else if (b.action === "close") dismissWin(win);
    return;
  }
  if (!pointIn(s.cardRect, x, y)) hideMenu();
}
function parseGesture(name, g) {
  var parts = name.split(".");
  if (parts[0] !== "meizu") return;
  var kind = parts[1];
  if (kind === "corner") { cornerGesture(parts[2], g); return; }
  if (kind === "sidebar") { sidebarGesture(parts[2], g); return; }
  if (kind === "fan") { fanGesture(g); return; }
  if (kind === "outside") { outsideGesture(g); return; }
  if (kind === "more") { moreGesture(g); return; }
  if (kind === "menu") { menuGesture(g); return; }
  var sub = kind, action = "", id = 0;
  if (parts.length === 4) { action = parts[2]; id = Number(parts[3]); }
  else if (parts.length === 3) { id = Number(parts[2]); }
  else return;
  var win = null;
  for (var i = 0; i < windows.length; i++) if (windows[i].id === id) { win = windows[i]; break; }
  if (!win || win.closing) return;
  if (sub === "handle") { handleGesture(win, action, g); return; }
  if (sub === "mini") { miniGesture(win, action, g); return; }
  if (sub === "ear") { earGesture(win, action, g); return; }
  if (g.state() !== 3) return;
  if (sub === "minclose" && win.mode === "mini") { dismissWin(win); return; }
}
function onGestureReal(name, g) { parseGesture(name, g); }

hook(GESTURE_TARGET, GESTURE_ACTION, function (self, orig, recognizer) {
  var name = "";
  try { name = String(recognizer.name()); } catch (e) {}
  if (!name || name.indexOf("meizu.") !== 0) { orig(recognizer); return; }
  try { onGestureReal(name, recognizer); }
  catch (e) { noteErr("gesture", e); }
});

// ---------------- 窗口菜单（尺寸 / 模式 / 关闭） ----------------
function hideMenu() {
  if (!menuState) return;
  removeView(menuState.overlay);
  menuState = null;
}
function showWinMenu(win) {
  if (!holder || !win) return;
  hideMenu();
  var sc = screenRect(), w = sc[2], h = sc[3];
  var mw = Math.min(252, w - 24), mh = 128;
  var x = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - mw / 2), 10, w - mw - 10);
  var yBelow = Math.round(win.frame[1] + win.frame[3] + 10);
  var y = yBelow + mh <= h - 20 ? yBelow : Math.max(10, Math.round(win.frame[1] - mh - 10));
  var overlay = uiView([0, 0, w, h], null, 0);
  if (!overlay) return;
  safe("menuOverlay", function () { overlay.setUserInteractionEnabled_(true); });
  addGesture("UITapGestureRecognizer", "meizu.menu", overlay);
  var card = uiView([x, y, mw, mh], rgb(0.11, 0.11, 0.14, 0.97), 24);
  if (!card) { removeView(overlay); return; }
  safe("menuCard", function () { card.setUserInteractionEnabled_(false); });
  overlay.addSubview_(card);
  var title = uiLabel([16, 10, mw - 32, 22], appDisplayName(win.bundle), 15, white(0.96), 0);
  if (title) card.addSubview_(title);
  var buttons = [];
  var cur = win.sizeKey || String(P("bubbleSize", "中"));
  var labels = ["小", "中", "大"];
  var bw = Math.floor((mw - 32 - 12) / 3);
  for (var i = 0; i < labels.length; i++) {
    var lbl = labels[i];
    var bx = 16 + i * (bw + 6), by = 38, bh = 32;
    var selected = cur === lbl;
    var btn = uiView([bx, by, bw, bh], selected ? rgb(0.22, 0.52, 1.0, 0.95) : white(0.13), 13);
    if (btn) {
      btn.setUserInteractionEnabled_(false);
      btn.addSubview_(uiLabel([0, 0, bw, bh], lbl, 14, white(0.96), 1));
      card.addSubview_(btn);
    }
    buttons.push({ rect: [x + bx, y + by, bw, bh], action: "size", value: lbl });
  }
  var modes = [["迷你", "mini"], ["全屏", "full"], ["关闭", "close"]];
  for (var j = 0; j < modes.length; j++) {
    var bx2 = 16 + j * (bw + 6), by2 = 78, bh2 = 32;
    var col = modes[j][1] === "close" ? rgb(1.0, 0.25, 0.25, 0.16) : white(0.13);
    var txtCol = modes[j][1] === "close" ? rgb(1.0, 0.45, 0.45, 1) : white(0.96);
    var b2 = uiView([bx2, by2, bw, bh2], col, 13);
    if (b2) {
      b2.setUserInteractionEnabled_(false);
      b2.addSubview_(uiLabel([0, 0, bw, bh2], modes[j][0], 14, txtCol, 1));
      card.addSubview_(b2);
    }
    buttons.push({ rect: [x + bx2, y + by2, bw, bh2], action: modes[j][1] });
  }
  holder.addSubview_(overlay);
  menuState = { win: win, overlay: overlay, card: card, cardRect: [x, y, mw, mh], buttons: buttons };
  orderOverlays();
  popIn(card, 0.9);
}

// ---------------- 调试命令（pref dbg） ----------------
function runDebug(cmd) {
  var parts = String(cmd).split(":");
  var act = parts[0];
  if (act === "open" && parts[1]) { openAppInWindow(parts[1], parts[2] || "normal", null); }
  else if (act === "mini" && windows.length) { setMode(windows[windows.length - 1], "mini", true); }
  else if (act === "normal" && windows.length) { setMode(windows[windows.length - 1], "normal", true); }
  else if (act === "full" && windows.length) { openAppFull(windows[windows.length - 1]); }
  else if (act === "close" && windows.length) { closeWin(windows[windows.length - 1]); }
  else if (act === "closeall") { closeAllWins(); }
  else if (act === "dock" && windows.length) {
    var dw = windows[windows.length - 1];
    dw.dockSide = (dw.frame[0] + dw.frame[2] / 2 < currentScreen[2] / 2) ? "left" : "right";
    dw.miniPos = [dw.frame[0], dw.frame[1]];
    setMode(dw, "docked", false);
  }
  else if (act === "menu" && windows.length) { showWinMenu(windows[windows.length - 1]); }
  else if (act === "fan") { showFan(parts[1] || "right"); }
  else if (act === "more") { openMorePanel(); }
  else if (act === "hide") { hideFan(); hideMorePanel(); hideMenu(); }
  else { log("[魅族小窗] dbg 未知: " + cmd); return; }
  log("[魅族小窗] dbg " + cmd + " ok");
}
function checkDbg() {
  var cmd = String(P("dbg", ""));
  if (!cmd || cmd === lastDbg) return;
  lastDbg = cmd;
  runDebug(cmd);
}

// ---------------- 开关 / 设置 ----------------
function applyActive() {
  var want = switchOn && !!P("enabled", true);
  if (!want) { if (active) disableAll(); return; }
  var was = active;
  active = true;
  if (ensureHost()) {
    applyOrientation(false);
    refreshCornerVisibility();
    updateOutside();
    orderOverlays();
    for (var i = 0; i < windows.length; i++) updateChrome(windows[i], windows[i].mode);
  }
  if (!was) log("[魅族小窗] 已启用");
}
function disableAll() {
  active = false;
  lastDisplay = null;
  pendingOpens = {};
  hideFan();
  cornerFans = {};
  hideMorePanel();
  hideMenu();
  closeAllWins();
  if (outsideView) setHidden(outsideView, true);
  refreshCornerVisibility();
  log("[魅族小窗] 已停用");
}
function checkScene(win) {
  if (win.closing) return;
  var valid = safe("validScene", function () { return win.scene.isValid(); }, true);
  var size;
  if (valid) {
    var settings = maintainScene(win);
    // 部分 App 的 frame 在宿主旋转完成后一拍才更新。
    if (settings && !win.handlePan && !win.miniDrag && !win.earPan) {
      var f = settings.frame();
      if (f && f[2] > 0 && f[3] > 0 && (f[2] !== win.sceneSize[0] || f[3] !== win.sceneSize[1])) size = [f[2], f[3]];
    }
  } else {
    var replacement = sceneOf(win.bundle);
    if (!replacement || !attachScene(win, replacement)) return;
    size = sceneSize(replacement);
  }
  if (size) {
    withTransaction(function () {
      stopAnim(win);
      win.handlePan = win.miniDrag = win.earPan = null;
      resizeCanvas(win, size);
      applyFrame(win, win.mode === "docked" ? dockFrame(win) : targetFrame(win, win.mode), win.mode);
      updateChrome(win, win.mode);
    });
  }
  ensureKeyboardLock(win);
}
function tick() {
  if (!active || Date.now() - lastMotionAt < 160 || !ensureHost()) return;
  applyOrientation(false);
  refreshCornerVisibility();
  if (windows.length && !isLockScreen()) {
    for (var wi = 0; wi < windows.length; wi++) safe("checkScene", function () { checkScene(windows[wi]); });
  }
  checkDbg();
}

onSwitch(function (on) {
  switchOn = !!on;
  applyActive();
});
onPrefs(function () {
  sideBarKey = "";
  cornerFans = {};
  if (!switchOn || !P("enabled", true)) { if (active) disableAll(); return; }
  if (!active) active = true;
  if (ensureHost()) {
    refreshCornerVisibility();
    updateOutside();
    orderOverlays();
    for (var i = 0; i < windows.length; i++) {
      resizeMini(windows[i]);
      updateChrome(windows[i], windows[i].mode);
    }
  }
  checkDbg();
});
lastDbg = String(P("dbg", ""));
after(1.0, function () { applyActive(); });
tickTimer = every(0.5, tick);
// 兼容没有 frontDisplayDidChange: 的系统，并覆盖只进入多任务界面的情况。
every(0.18, function () {
  if (!active || activeDrags || cornerPan) return;
  if (Object.keys(pendingOpens).length || windows.some(function (win) { return win.mode === "normal" && !win.closing; })) {
    observeDisplay();
  } else lastDisplay = null;
});
