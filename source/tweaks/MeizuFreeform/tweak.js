// 魅族小窗全手势 (Meizu Freeform) for jinsb
// 2.1 自研轻量小窗引擎：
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
var keyboardWindow = null;

var windows = [];
var cornerHits = [];
var fanState = null;
var moreState = null;
var menuState = null;
var outsideLastTap = 0;

var nextWinId = 1;
var iconCache = {};
var errLogged = {};
var allAppsCache = null;
var pendingOpens = {};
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
    if (keyboardWindow) {
      safe("orientKbWin", function () {
        keyboardWindow.setTransform_([1, 0, 0, 1, 0, 0]);
        keyboardWindow.setBounds_([0, 0, sr[2], sr[3]]);
        keyboardWindow.setCenter_([hb[0] + hb[2] / 2, hb[1] + hb[3] / 2]);
        keyboardWindow.setTransform_(orientationMatrix(o));
      });
    }
    layoutCornerHits();
  }
  hideFan();
  hideMorePanel();
  hideMenu();
  for (var i = 0; i < windows.length; i++) {
    var win = windows[i];
    if (win.scene) {
      var sz = sceneSize(win.scene);
      if (sz && sz[0] > 0 && sz[1] > 0) { win.sceneSize = sz; win.aspect = sz[1] / sz[0]; }
    }
    stopAnim(win);
    if (win.mode === "docked") {
      showEar(win);
      updateChrome(win, win.mode);
    } else if (win.mode === "mini") {
      win.miniPos = null;
      var mf = placeMiniAtSide(win);
      applyFrame(win, mf, "mini", true);
      updateChrome(win, "mini");
    } else {
      var nf = computeNormalFrame(win);
      applyFrame(win, nf, "normal", true);
      updateChrome(win, "normal");
    }
  }
  orderOverlays();
  log("[魅族小窗] 方向 " + currentOrient + " 屏幕 " + Math.round(sr[2]) + "x" + Math.round(sr[3]) +
    (oldScreen[2] !== sr[2] || oldScreen[3] !== sr[3] ? "（尺寸变化）" : ""));
  return true;
}

// ---------------- 动画 ----------------
function springTransform(layer, from, to, damping, stiffness, duration, key) {
  if (!layer) return;
  safe("springAnim", function () {
    var NSValue = C("NSValue"), CASpring = C("CASpringAnimation");
    if (!NSValue || !CASpring) return;
    var fw = to[2], fh = to[3];
    if (!(fw > 0 && fh > 0)) return;
    var sx = from[2] / fw, sy = from[3] / fh;
    var tx = (from[0] + from[2] / 2) - (to[0] + to[2] / 2);
    var ty = (from[1] + from[3] / 2) - (to[1] + to[3] / 2);
    if (Math.abs(sx - 1) < 0.003 && Math.abs(sy - 1) < 0.003 && Math.abs(tx) < 0.5 && Math.abs(ty) < 0.5) return;
    var anim = CASpring.animationWithKeyPath_("transform");
    anim.setFromValue_(NSValue.valueWithCGAffineTransform_([sx, 0, 0, sy, tx, ty]));
    anim.setToValue_(NSValue.valueWithCGAffineTransform_([1, 0, 0, 1, 0, 0]));
    anim.setDamping_(damping || 26);
    anim.setStiffness_(stiffness || 250);
    anim.setMass_(1);
    anim.setInitialVelocity_(0);
    anim.setDuration_(duration || 0.45);
    layer.addAnimation_forKey_(anim, key || "meizu.anim");
  });
}
function popIn(view, scale) {
  if (!view) return;
  safe("popIn", function () {
    var NSValue = C("NSValue"), CASpring = C("CASpringAnimation");
    if (!NSValue || !CASpring) return;
    var s = scale || 0.4;
    var anim = CASpring.animationWithKeyPath_("transform");
    anim.setFromValue_(NSValue.valueWithCGAffineTransform_([s, 0, 0, s, 0, 0]));
    anim.setToValue_(NSValue.valueWithCGAffineTransform_([1, 0, 0, 1, 0, 0]));
    anim.setDamping_(18);
    anim.setStiffness_(260);
    anim.setMass_(1);
    anim.setInitialVelocity_(0);
    anim.setDuration_(0.42);
    view.layer().addAnimation_forKey_(anim, "meizu.pop");
  });
}
function fadeIn(view, duration) {
  if (!view) return;
  safe("fadeIn", function () {
    var CABasic = C("CABasicAnimation");
    if (!CABasic) return;
    var anim = CABasic.animationWithKeyPath_("opacity");
    anim.setFromValue_(0);
    anim.setToValue_(1);
    anim.setDuration_(duration || 0.18);
    view.layer().addAnimation_forKey_(anim, "meizu.fade");
  });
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
  safe("gestureSetup", function () {
    g.setName_(name);
    if (configure) configure(g);
    view.addGestureRecognizer_(g);
  });
  return g;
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
      } else if (d.indexOf("MeizuFreeform-") >= 0 && w !== hostWindow) {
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
  var hb = hostBounds();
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
    log("[魅族小窗] 宿主就绪（自研 presenter 引擎 2.1）");
  }
  return true;
}

// 边角触发区：左下 / 右下各一个较大的透明热区，带原生 pan 手势
function ensureCornerHits() {
  if (!holder || cornerHits.length) return;
  for (var s = 0; s < 2; s++) {
    var side = s === 0 ? "L" : "R";
    var v = uiView([0, 0, 84, 84], null, 0);
    if (!v) continue;
    safe("cornerHit", function () {
      v.setBackgroundColor_(clearColor());
      v.setUserInteractionEnabled_(true);
    });
    addGesture("UIPanGestureRecognizer", "meizu.corner." + side, v);
    holder.addSubview_(v);
    cornerHits.push({ view: v, side: side });
  }
}
function layoutCornerHits() {
  if (!holder || !cornerHits.length) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var z = 84;
  for (var i = 0; i < cornerHits.length; i++) {
    var hitObj = cornerHits[i];
    var fx = hitObj.side === "L" ? 0 : w - z;
    setFrameSafe(hitObj.view, [fx, h - z, z, z]);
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
function refreshCornerVisibility() {
  var home = isHomeScreen();
  var showCorners = home || !!P("cornerInApps", false);
  var left = active && showCorners && !!P("cornerLeft", true);
  var right = active && showCorners && !!P("cornerRight", true);
  for (var i = 0; i < cornerHits.length; i++) {
    var h = cornerHits[i];
    var show = h.side === "L" ? left : right;
    setHidden(h.view, !show);
  }
  ensureSideBar();
  if (sideBar) {
    var locked = isLockScreen();
    var showSide = active && switchOn && !!P("enabled", true) && !home && !locked && !!P("appSideBar", true);
    setHidden(sideBar, !showSide);
    if (showSide) {
      var sc = screenRect();
      var key = Math.round(sc[2]) + "x" + Math.round(sc[3]);
      if (sideBarKey !== key) { sideBarKey = key; layoutSideBar(); }
      bringFront(sideBar);
    }
  }
}
function orderOverlays() {
  if (!holder) return;
  safe("orderBack", function () { if (outsideView) holder.sendSubviewToBack_(outsideView); });
  for (var i = 0; i < windows.length; i++) {
    var win = windows[i];
    if (win.earView && win.mode === "docked") bringFront(win.earView);
    if (win.chromeViews) for (var k = 0; k < win.chromeViews.length; k++) bringFront(win.chromeViews[k]);
  }
  for (var j = 0; j < cornerHits.length; j++) bringFront(cornerHits[j].view);
  if (sideBar) bringFront(sideBar);
  for (var kk = 0; kk < windows.length; kk++) {
    var kv = windows[kk].keyboardViews;
    if (kv) for (var ki = 0; ki < kv.length; ki++) bringFront(kv[ki]);
  }
  if (fanState && fanState.overlay) bringFront(fanState.overlay);
  if (moreState && moreState.overlay) bringFront(moreState.overlay);
  if (menuState && menuState.overlay) bringFront(menuState.overlay);
}

// ---------------- 窗口几何 / 动画 ----------------
function createLayerHost(scene, sz) {
  var Cls = C("_UISceneLayerHostContainerView");
  if (!Cls) return null;
  var c = safe("layerHostInit", function () {
    return Cls.alloc().initWithScene_debugDescription_(scene, "MeizuFreeform");
  }, null);
  if (!c) {
    c = safe("layerHostInit2", function () {
      return Cls.alloc().initWithScene_(scene);
    }, null);
  }
  if (!c) return null;
  safe("layerHostFrame", function () { c.setFrame_([0, 0, sz[0], sz[1]]); });
  return c;
}
function ensureKeyboardWindow() {
  if (keyboardWindow) return keyboardWindow;
  var TW = C("SBFTouchPassThroughWindow");
  var scene = hostScene();
  if (!TW || !scene) return null;
  var sc = screenRect(), hb = hostBounds();
  var w = safe("makeKbWin", function () {
    return TW.alloc().initWithWindowScene_role_debugName_(scene, null, "MeizuKb");
  }, null);
  if (!w) return null;
  safe("kbWinSetup", function () {
    w.setWindowLevel_(3002);
    w.setBackgroundColor_(clearColor());
    w.setTransform_([1, 0, 0, 1, 0, 0]);
    w.setBounds_([0, 0, sc[2], sc[3]]);
    w.setCenter_([hb[0] + hb[2] / 2, hb[1] + hb[3] / 2]);
    w.setTransform_(orientationMatrix(currentOrient));
    w.setHidden_(true);
    whenGone(w, "setHidden:", 1);
  });
  keyboardWindow = w;
  return keyboardWindow;
}
function hideKeyboardWindowIfEmpty() {
  if (!keyboardWindow) return;
  var has = false;
  safe("kbWinCount", function () {
    var ss = toArray(keyboardWindow.subviews());
    has = ss.length > 0;
  });
  if (!has) safe("kbWinHide", function () { keyboardWindow.setHidden_(true); });
}
function rebuildWinLayers(win) {
  if (!win || !win.contentHost || !win.scene) return;
  var layers = [];
  safe("getLayers", function () {
    var lm = win.scene.layerManager();
    if (lm) layers = toArray(lm.layers());
  });
  var sigParts = [String(layers.length)];
  for (var si = 0; si < layers.length; si++) {
    var id = "";
    safe("layerId", function (layer) {
      return function () {
        if (layer.respondsToSelector_("contextID")) id = String(layer.contextID());
        else if (layer.respondsToSelector_("identifier")) id = String(layer.identifier());
      };
    }(layers[si]));
    sigParts.push(id);
  }
  var sig = sigParts.join(",");
  if (win.layerSig === sig) return;
  win.layerSig = sig;
  if (win.keyboardViews) {
    for (var k = 0; k < win.keyboardViews.length; k++) removeView(win.keyboardViews[k]);
    hideKeyboardWindowIfEmpty();
  }
  win.keyboardViews = [];
  var oldSubs = toArray(win.contentHost.subviews());
  for (var j = 0; j < oldSubs.length; j++) removeView(oldSubs[j]);
  var sw = win.sceneSize[0], sh = win.sceneSize[1];
  var classLog = [];
  for (var i = 0; i < layers.length; i++) {
    var hv = safe("createLayerHostView", function (layer) {
      return function () { return win.contentHost._createHostViewForLayer_(layer); };
    }(layers[i]), null);
    if (!hv) continue;
    var desc = String(hv);
    classLog.push(desc.slice(0, 48));
    var isKb = false;
    safe("kbCheck", function () {
      function hasKb(v, depth) {
        if (!v || depth > 3) return false;
        var dd = String(v).toLowerCase();
        if (dd.indexOf("keyboard") >= 0 || dd.indexOf("externalscenelayerhost") >= 0) return true;
        var ss = toArray(v.subviews());
        for (var q = 0; q < ss.length && q < 8; q++) {
          if (hasKb(ss[q], depth + 1)) return true;
        }
        return false;
      }
      isKb = hasKb(hv, 0);
    });
    if (isKb) {
      safe("kbHostAdd", function (hh) {
        return function () {
          hh.setHidden_(false);
          hh.setUserInteractionEnabled_(true);
          var fr = null;
          safe("kbFrameRead", function () { fr = hh.frame(); });
          if (!fr || Number(fr[2]) <= 0 || Number(fr[3]) <= 0) {
            var sc = screenRect();
            hh.setFrame_([0, 0, sc[2], sc[3]]);
          }
        };
      }(hv));
      var kw = ensureKeyboardWindow();
      var afterFr = null;
      if (kw) {
        safe("kbWinAdd", function () {
          var sc2 = screenRect();
          kw.setHidden_(false);
          kw.addSubview_(hv);
          hv.setHidden_(false);
          hv.setUserInteractionEnabled_(true);
          hv.setTransform_([1, 0, 0, 1, 0, 0]);
          hv.setBounds_([0, 0, sc2[2], sc2[3]]);
          hv.setCenter_([sc2[2] / 2, sc2[3] / 2]);
          hv.setFrame_([0, 0, sc2[2], sc2[3]]);
          safe("kbLayout", function () { hv.setNeedsLayout_(); hv.layoutIfNeeded_(); });
          safe("kbBring", function () { kw.bringSubviewToFront_(hv); });
          safe("kbFrameAfter", function () { afterFr = hv.frame(); });
        });
      }
      win.keyboardViews.push(hv);
      log("[魅族小窗] 键盘层 " + desc.slice(0, 70) + " => " + String(afterFr));
    } else {
      safe("layerHostFrame2", function (hh) {
        return function () { hh.setTransform_([1, 0, 0, 1, 0, 0]); hh.setFrame_([0, 0, sw, sh]); };
      }(hv));
      win.contentHost.addSubview_(hv);
    }
  }
  layoutContent(win, win.frame[2], win.frame[3]);
  orderOverlays();
  log("[魅族小窗] 场景图层 " + layers.length + " 个 [" + classLog.join(" | ") + "]" + (win.keyboardViews.length ? "（含键盘层）" : ""));
}
function sceneSize(scene) {
  var sz = null;
  safe("sceneSize", function () {
    var f = scene.settings().frame();
    if (f && Number(f[2]) > 0 && Number(f[3]) > 0) sz = [Number(f[2]), Number(f[3])];
  });
  if (!sz) { var sc = screenRect(); sz = [sc[2], sc[3]]; }
  return sz;
}
function bubbleBaseLong() {
  var sc = screenRect(), long = Math.max(sc[2], sc[3]);
  var k = String(P("bubbleSize", "中"));
  var frac = k === "小" ? 0.27 : (k === "大" ? 0.43 : 0.35);
  return Math.round(long * frac);
}
function miniSizeFor(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var L = bubbleBaseLong();
  var bw, bh;
  if (aspect >= 1) {
    bh = L; bw = Math.round(bh / aspect);
    var maxBh = Math.round(h * 0.78);
    if (bh > maxBh) { bh = maxBh; bw = Math.round(bh / aspect); }
    if (bw > w * 0.5) { bw = Math.round(w * 0.5); bh = Math.round(bw * aspect); }
  } else {
    bw = L; bh = Math.round(bw * aspect);
    var maxBw = Math.round(w * 0.58);
    if (bw > maxBw) { bw = maxBw; bh = Math.round(bw * aspect); }
    if (bh > h * 0.72) { bh = Math.round(h * 0.72); bw = Math.round(bh / aspect); }
  }
  bw = Math.max(48, bw); bh = Math.max(48, bh);
  return [bw, bh];
}
function computeNormalFrame(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var nw = Math.round(w * 0.86), nh = Math.round(nw * aspect);
  var land = isLandscape();
  var maxH = Math.round(h * (land ? 0.88 : 0.74));
  if (nh > maxH) { nh = maxH; nw = Math.round(nh / aspect); }
  var maxW = Math.round(w * (land ? 0.88 : 0.9));
  if (nw > maxW) { nw = maxW; nh = Math.round(nw * aspect); }
  var nx = Math.round((w - nw) / 2);
  var ny = Math.round((h - nh) / 2 - h * 0.02);
  if (ny < 16) ny = 16;
  if (ny + nh > h - 16) ny = h - 16 - nh;
  return [nx, ny, nw, nh];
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
    win.miniPos = [x, y];
  }
  var mx = clamp(win.miniPos[0], 8, w - bw - 8);
  var my = clamp(win.miniPos[1], 28, h - bh - 36);
  return [Math.round(mx), Math.round(my), bw, bh];
}
function placeMiniAtSide(win) {
  win.miniPos = null;
  return computeMiniFrame(win);
}
function layoutContent(win, boxW, boxH) {
  if (!win || !win.contentHost) return;
  var sw = win.sceneSize[0], sh = win.sceneSize[1];
  if (!(sw > 0 && sh > 0 && boxW > 0 && boxH > 0)) return;
  safe("layoutContent", function () {
    var scale = Math.min(boxW / sw, boxH / sh);
    win.contentHost.setTransform_([1, 0, 0, 1, 0, 0]);
    win.contentHost.setBounds_([0, 0, sw, sh]);
    win.contentHost.setCenter_([boxW / 2, boxH / 2]);
    win.contentHost.setTransform_([scale, 0, 0, scale, 0, 0]);
  });
}
function applyFrame(win, f, mode, final) {
  if (!win || !win.box) return;
  win.frame = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
  if (mode !== "docked") {
    safe("boxFrame", function () {
      win.box.setTransform_([1, 0, 0, 1, 0, 0]);
      win.box.setFrame_(win.frame);
    });
  }
  if (win.miniOverlay) {
    var miniHide = (mode !== "mini");
    if (win.miniHidden !== miniHide) {
      win.miniHidden = miniHide;
      safe("miniVis", function () { win.miniOverlay.setHidden_(miniHide); });
    }
  }
  var radius = mode === "mini" ? 20 : 26;
  if (win.appliedRadius !== radius) {
    win.appliedRadius = radius;
    safe("boxRadius", function () {
      win.box.layer().setCornerRadius_(radius);
      win.box.layer().setMasksToBounds_(true);
    });
  }
  if (final) {
    layoutContent(win, win.frame[2], win.frame[3]);
    if (win.miniOverlay) safe("miniFrame", function () { win.miniOverlay.setFrame_([0, 0, win.frame[2], win.frame[3]]); });
  }
}
function stopAnim(win) {
  if (!win) return;
  if (win.box) safe("animRemove", function () { win.box.layer().removeAnimationForKey_("meizu.box"); });
  win.chromeToken = (win.chromeToken || 0) + 1;
}
function animateWin(win, to, mode, done, fromRect) {
  if (!win || !win.box) return;
  stopAnim(win);
  hideChrome(win);
  var from = (fromRect && fromRect.length === 4) ? fromRect.slice() : win.frame.slice();
  var token = win.chromeToken;
  applyFrame(win, to, mode, true);
  springTransform(win.box.layer(), from, to, 26, 250, 0.46, "meizu.box");
  after(0.40, function () {
    if (windows.indexOf(win) < 0) return;
    if (win.chromeToken !== token || win.mode !== mode) return;
    layoutContent(win, win.frame[2], win.frame[3]);
    updateChrome(win, win.mode);
  });
  if (done) done();
}

// ---------------- 窗口悬浮控件 ----------------
function makeChromeView(frame, text, textColor, radius) {
  var v = uiView(frame, rgb(0.10, 0.10, 0.13, 0.88), radius === undefined ? frame[3] / 2 : radius);
  if (!v) return null;
  safe("chromeUI", function () { v.setUserInteractionEnabled_(true); });
  var lb = uiLabel([0, 0, frame[2], frame[3]], text, 12, textColor || white(0.96), 1);
  if (lb) v.addSubview_(lb);
  holder.addSubview_(v);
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
  holder.addSubview_(v);
  safe("chromeHide", function () { v.setHidden_(true); });
  return v;
}
function ensureChrome(win) {
  if (win.chromeViews) return;
  var views = [];
  win.handle = makeHandleView();
  if (win.handle) {
    addGesture("UITapGestureRecognizer", "meizu.handle.tap." + win.id, win.handle);
    addGesture("UIPanGestureRecognizer", "meizu.handle.pan." + win.id, win.handle);
    views.push(win.handle);
  }
  win.miniClose = makeChromeView([0, 0, 28, 28], "×", white(0.96), 14);
  if (win.miniClose) {
    addGesture("UITapGestureRecognizer", "meizu.minclose." + win.id, win.miniClose);
    views.push(win.miniClose);
  }
  win.miniBar = uiView([0, 0, 84, 26], rgb(0.06, 0.06, 0.08, 0.62), 13);
  if (win.miniBar) {
    safe("miniBarUI", function () { win.miniBar.setUserInteractionEnabled_(true); });
    var mbar = uiView([22, 10.5, 40, 5], white(0.95), 2.5);
    if (mbar) {
      safe("miniBarInner", function () { mbar.setUserInteractionEnabled_(false); });
      win.miniBar.addSubview_(mbar);
    }
    holder.addSubview_(win.miniBar);
    safe("miniBarHide", function () { win.miniBar.setHidden_(true); });
    addGesture("UIPanGestureRecognizer", "meizu.mini.drag." + win.id, win.miniBar);
    addGesture("UITapGestureRecognizer", "meizu.mini.bartap." + win.id, win.miniBar);
    views.push(win.miniBar);
  }
  win.chromeViews = views;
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
function syncMiniChrome(win) {
  if (!win || !win.chromeViews) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  if (win.miniClose) setFrameSafe(win.miniClose, [clamp(Math.round(win.frame[0] + win.frame[2] - 30), 2, Math.max(2, w - 30)), clamp(Math.round(win.frame[1] + 4), 2, Math.max(2, h - 30)), 28, 28]);
  if (win.miniBar) {
    var barX = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - 42), 4, Math.max(4, w - 88));
    var barY = Math.round(win.frame[1] - 26);
    if (barY < 4) barY = 4;
    setFrameSafe(win.miniBar, [barX, barY, 84, 26]);
  }
}
function updateChrome(win, mode) {
  if (!win || !holder || !active) return;
  ensureChrome(win);
  var sc = screenRect(), w = sc[2], h = sc[3];
  var show = [false, false, false];
  var frames = [null, null, null];
  var handleVertical = false, handleCX = 0, handleCY = 0;
  if (switchOn && P("enabled", true)) {
    if (mode === "normal") {
      show[0] = true;
      if (isLandscape()) {
        handleVertical = true;
        var cy = clamp(win.frame[1] + win.frame[3] / 2, 82, Math.max(82, h - 82));
        var leftSpace = win.frame[0];
        var rightSpace = w - (win.frame[0] + win.frame[2]);
        if (rightSpace >= leftSpace) handleCX = Math.min(w - 21, win.frame[0] + win.frame[2] + 23);
        else handleCX = Math.max(21, win.frame[0] - 23);
        handleCY = cy;
      } else {
        var hw = 160, hh = 38;
        var hx = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - hw / 2), 6, Math.max(6, w - hw - 6));
        var hy = Math.round(win.frame[1] + win.frame[3] + 6);
        if (hy + hh > h - 4) hy = h - hh - 4;
        if (hy < win.frame[1] + win.frame[3] - hh + 8) hy = win.frame[1] + win.frame[3] - hh + 8;
        frames[0] = [hx, hy, hw, hh];
      }
    } else if (mode === "mini") {
      show[1] = true;
      show[2] = true;
      frames[1] = [clamp(Math.round(win.frame[0] + win.frame[2] - 30), 2, Math.max(2, w - 30)), clamp(Math.round(win.frame[1] + 4), 2, Math.max(2, h - 30)), 28, 28];
      var barX = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - 42), 4, Math.max(4, w - 88));
      var barY = Math.round(win.frame[1] - 26);
      if (barY < 4) barY = 4;
      frames[2] = [barX, barY, 84, 26];
    }
  }
  for (var i = 0; i < win.chromeViews.length; i++) {
    var v = win.chromeViews[i];
    if (!v) continue;
    if (i === 0 && handleVertical && show[i]) {
      safe("chromePosV", function (vv, cx, cy) {
        return function () {
          vv.setTransform_([1, 0, 0, 1, 0, 0]);
          vv.setBounds_([0, 0, 160, 38]);
          vv.setCenter_([cx, cy]);
          vv.setTransform_([0, 1, -1, 0, 0, 0]);
        };
      }(v, handleCX, handleCY));
    } else if (frames[i] && show[i]) {
      safe("chromePos", function (vv, ff) { return function () { vv.setTransform_([1, 0, 0, 1, 0, 0]); vv.setFrame_(ff); }; }(v, frames[i]));
    }
    if (win._chromeShow[i] !== show[i]) {
      win._chromeShow[i] = show[i];
      setHidden(v, !show[i]);
      if (show[i]) safe("chromeFade", function (vv) { return function () { vv.setAlpha_(0); var CABasic = C("CABasicAnimation"); if (CABasic) { var a = CABasic.animationWithKeyPath_("opacity"); a.setFromValue_(0); a.setToValue_(1); a.setDuration_(0.18); vv.layer().addAnimation_forKey_(a, "meizu.fade"); } vv.setAlpha_(1); }; }(v));
    }
    if (show[i]) bringFront(v);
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
  var y = win.frame ? win.frame[1] : Math.round(h * 0.6);
  y = clamp(y, 36, h - eh - 46);
  var x = side === "left" ? 0 : w - ew;
  win.earRect = [x, y, ew, eh];
  safe("earFrame", function () { win.earView.setTransform_([1, 0, 0, 1, 0, 0]); win.earView.setFrame_([x, y, ew, eh]); });
  if (win.earArrow) safe("earArrow", function () { win.earArrow.setText_(side === "left" ? "›" : "‹"); });
  if (win.earIcon) {
    var img = iconFor(win.bundle);
    if (img) safe("earImg", function () { win.earIcon.setImage_(img); });
  }
  setHidden(win.earView, false);
  bringFront(win.earView);
  orderOverlays();
  popIn(win.earView, 0.7);
}

// ---------------- 外部遮罩 / 模式切换 ----------------
function updateOutside() {
  if (!outsideView) return;
  var anyNormal = false;
  for (var i = 0; i < windows.length; i++) if (windows[i].mode === "normal") anyNormal = true;
  var pref = String(P("outsideTap", "单击关闭"));
  var show = active && anyNormal && pref !== "不关闭";
  setHidden(outsideView, !show);
  if (show) orderOverlays();
}
function updateWindowFrameForMode(win, mode) {
  if (mode === "mini") return computeMiniFrame(win);
  return computeNormalFrame(win);
}
function setMode(win, mode, animate, done, fromRect) {
  if (!win || windows.indexOf(win) < 0) return;
  if (!holder) return;
  if (mode === "full") { openAppFull(win); return; }
  var oldMode = win.mode;
  if (oldMode === mode) {
    var f0 = updateWindowFrameForMode(win, mode);
    if (animate) animateWin(win, f0, mode, done, fromRect);
    else { stopAnim(win); applyFrame(win, f0, mode, true); updateChrome(win, mode); if (done) done(); }
    return;
  }
  if (oldMode === "mini") {
    var scm = screenRect();
    win.miniPos = [clamp(win.frame[0], 8, scm[2] - win.frame[2] - 8), clamp(win.frame[1], 28, scm[3] - win.frame[3] - 36)];
  }
  if (mode === "docked") {
    stopAnim(win);
    var ssc = screenRect();
    var dmw = win.frame[2], dmh = win.frame[3];
    win.dockSide = win.dockSide || (win.frame[0] + win.frame[2] / 2 < ssc[2] / 2 ? "left" : "right");
    var dfy = clamp(win.frame[1], 36, ssc[3] - dmh - 46);
    win.miniPos = [win.dockSide === "left" ? 10 : ssc[2] - dmw - 10, dfy];
    win.frame = [win.miniPos[0], dfy, dmw, dmh];
    win.mode = "docked";
    hideChrome(win);
    safe("dockOffscreen", function () {
      win.box.setTransform_([1, 0, 0, 1, 0, 0]);
      win.box.setHidden_(false);
      win.box.setFrame_([-3000, -3000, dmw, dmh]);
    });
    showEar(win);
    updateOutside();
    orderOverlays();
    return;
  }
  if (oldMode === "docked") {
    if (win.earView) setHidden(win.earView, true);
    setSceneForeground(win.scene, true);
    win.layerSig = "";
    rebuildWinLayers(win);
    safe("boxShow", function () { win.box.setHidden_(false); });
  }
  if (mode === "mini") {
    var sc = screenRect();
    win.miniSide = (win.frame[0] + win.frame[2] / 2 < sc[2] / 2) ? "left" : "right";
    if (win.miniSide === "left" && win.frame[0] + win.frame[2] / 2 >= sc[2] / 2) win.miniSide = "right";
  }
  win.mode = mode;
  var target = (mode === "mini") ? placeMiniAtSide(win) : updateWindowFrameForMode(win, mode);
  if (win.earView) setHidden(win.earView, true);
  safe("boxShow2", function () { win.box.setHidden_(false); });
  bringFront(win.box);
  updateOutside();
  orderOverlays();
  if (animate) {
    animateWin(win, target, mode, done, fromRect);
  } else {
    stopAnim(win);
    applyFrame(win, target, mode, true);
    updateChrome(win, mode);
    if (done) done();
  }
}
function bringWindowToFront(win) {
  if (!win || windows.indexOf(win) < 0) return;
  windows = windows.filter(function (x) { return x !== win; });
  windows.push(win);
  if (win.mode !== "docked") bringFront(win.box);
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
function setSceneForeground(scene, value) {
  if (!scene) return;
  safe("setFG", function () {
    var settings = scene.settings().mutableCopy();
    if (settings.respondsToSelector_("setForeground:")) settings.setForeground_(!!value);
    if (value && settings.respondsToSelector_("setOccluded:")) settings.setOccluded_(false);
    if (value && settings.respondsToSelector_("setDeactivationReasons:")) settings.setDeactivationReasons_(0);
    scene.updateSettings_withTransitionContext_(settings, null);
  });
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
        ok = !!app.launchApplicationWithIdentifier_suspended_(bundle, false);
      }
    } catch (e) { noteErr("launchFull", e); }
  }
  log("[魅族小窗] 全屏打开 " + appDisplayName(bundle) + (ok ? "" : "（启动调用失败）"));
}
function openAppFull(win) {
  if (!win || windows.indexOf(win) < 0) return;
  var bundle = win.bundle;
  closeWin(win);
  vibrate(1);
  launchAppFull(bundle);
}
function openAppInWindow(bundle, mode, origin) {
  if (!active || !holder || !bundle) return;
  bundle = String(bundle);
  if (bundle === "com.apple.springboard") return;
  for (var i = 0; i < windows.length; i++) {
    if (windows[i].bundle === bundle) {
      var exist = windows[i];
      bringWindowToFront(exist);
      if (exist.mode === "docked") setMode(exist, "mini", true);
      if (exist.mode === "mini") setMode(exist, "normal", true);
      return;
    }
  }
  if (pendingOpens[bundle]) return;
  var maxWins = Math.round(Number(P("maxWindows", 2)));
  if (!(maxWins >= 1)) maxWins = 2;
  while (windows.length >= maxWins) closeWin(windows[0]);
  var scene = sceneOf(bundle);
  if (scene) { createWin(bundle, scene, mode || "normal", origin); return; }
  pendingOpens[bundle] = true;
  var launched = false;
  try {
    C("UIApplication").sharedApplication().launchApplicationWithIdentifier_suspended_(bundle, true);
    launched = true;
  } catch (e) { noteErr("launchApp", e); }
  if (!launched) { delete pendingOpens[bundle]; toast("无法启动应用"); return; }
  var tries = 0;
  function poll() {
    if (!active) { delete pendingOpens[bundle]; return; }
    tries++;
    var scn = sceneOf(bundle);
    if (scn) { delete pendingOpens[bundle]; createWin(bundle, scn, mode || "normal", origin); return; }
    if (tries < 22) { after(0.3, poll); return; }
    delete pendingOpens[bundle];
    log("[魅族小窗] 打开失败（未找到场景）: " + bundle);
    toast("无法打开 " + appDisplayName(bundle));
  }
  after(0.35, poll);
}
function createWin(bundle, scene, initialMode, origin) {
  try {
    if (!holder) return;
    var sz = sceneSize(scene);
    var box = uiView([0, 0, sz[0], sz[1]], black(1), 0);
    if (!box) return;
    safe("boxClip", function () { box.setClipsToBounds_(true); box.layer().setMasksToBounds_(true); });
    var winId = nextWinId++;
    var forward = safe("isFG", function () { return !scene.settings().isForeground(); }, true);
    if (forward) setSceneForeground(scene, true);
    var contentHost = createLayerHost(scene, sz);
    if (!contentHost) {
      if (forward) setSceneForeground(scene, false);
      log("[魅族小窗] 无法创建图层宿主: " + bundle);
      removeView(box);
      return;
    }
    box.addSubview_(contentHost);
    var win = {
      id: winId, bundle: bundle, scene: scene, sceneSize: sz, aspect: sz[1] / sz[0],
      box: box, contentHost: contentHost, keyboardViews: [], layerSig: "", forward: forward,
      miniOverlay: null, mode: initialMode || "normal", frame: [0, 0, 0, 0], miniPos: null,
      miniSide: "right", sizeKey: null, earView: null, earIcon: null, earArrow: null, earRect: null,
      dockSide: null, appliedRadius: null, miniHidden: null, miniBar: null, chromeViews: null, _chromeShow: null,
      chromeToken: 0, lastTapAt: 0, justLongPressedAt: 0, handlePan: null, miniDrag: null, longPressed: false, earSwipe: false
    };
    // 迷你窗触控层：盖住缩略画面，接管单击 / 拖动 / 长按
    var ov = uiView([0, 0, sz[0], sz[1]], null, 0);
    if (ov) {
      safe("miniOverlayUI", function () {
        ov.setBackgroundColor_(clearColor());
        ov.setUserInteractionEnabled_(true);
        ov.setHidden_(true);
      });
      addGesture("UITapGestureRecognizer", "meizu.mini.tap." + winId, ov);
      addGesture("UILongPressGestureRecognizer", "meizu.mini.long." + winId, ov, function (g) {
        safe("longCfg", function () { g.setMinimumPressDuration_(0.45); });
      });
      box.addSubview_(ov);
      win.miniOverlay = ov;
    }
    holder.addSubview_(box);
    windows.push(win);
    rebuildWinLayers(win);
    after(0.30, function () {
      if (windows.indexOf(win) < 0) return;
      win.layerSig = "";
      rebuildWinLayers(win);
    });
    var finalFrame = (win.mode === "mini") ? placeMiniAtSide(win) : computeNormalFrame(win);
    var startFrame;
    if (win.mode === "normal") {
      if (origin && origin.length >= 2) {
        var ss = 46;
        startFrame = [origin[0] - ss / 2, origin[1] - ss / 2, ss, ss];
      } else {
        startFrame = [
          finalFrame[0] + finalFrame[2] * 0.18,
          finalFrame[1] + finalFrame[3] * 0.18,
          finalFrame[2] * 0.64,
          finalFrame[3] * 0.64
        ];
      }
    } else {
      startFrame = [finalFrame[0] + 20, finalFrame[1] + 20, finalFrame[2] * 0.5, finalFrame[3] * 0.5];
    }
    updateOutside();
    orderOverlays();
    animateWin(win, finalFrame, win.mode, null, startFrame);
    log("[魅族小窗] 打开 " + appDisplayName(bundle) + " (" + win.mode + ")");
  } catch (e) {
    noteErr("createWin", e);
  }
}
function closeWin(win) {
  if (!win || windows.indexOf(win) < 0) return;
  stopAnim(win);
  removeChrome(win);
  if (win.earView) { removeView(win.earView); win.earView = null; }
  if (win.keyboardViews) {
    for (var k = 0; k < win.keyboardViews.length; k++) removeView(win.keyboardViews[k]);
    win.keyboardViews = [];
    hideKeyboardWindowIfEmpty();
  }
  if (win.box) removeView(win.box);
  if (win.forward && win.scene) setSceneForeground(win.scene, false);
  windows = windows.filter(function (x) { return x !== win; });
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
function showFan(side, touchY, axis) {
  side = (side === "L" || side === "left") ? "left" : "right";
  var isSide = axis === "side";
  hideFan();
  if (!holder || !active) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var items = fanAppsList();
  var n = items.length;
  var overlay = uiView([0, 0, w, h], black(0.16), 0);
  if (!overlay) return;
  safe("fanUI", function () { overlay.setUserInteractionEnabled_(true); });
  addGesture("UITapGestureRecognizer", "meizu.fan", overlay);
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
      addFanTile(overlay, items[i], cxp, cyp, cells);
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
      addFanTile(overlay, items[j], cxp2, cyp2, cells);
    }
  }
  holder.addSubview_(overlay);
  bringFront(overlay);
  orderOverlays();
  fanState = { overlay: overlay, side: side, items: items, cells: cells, selected: -1, pivot: [pivotX, pivotY], label: label, axis: isSide ? "side" : "corner", maxAng: maxAng };
  for (var k = 0; k < cells.length; k++) {
    var v = cells[k].view;
    safe("fanPop", function (vv) { return function () { vv.setAlpha_(1); popIn(vv, 0.2); }; }(v));
  }
  fadeIn(overlay, 0.16);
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
  if (!fanState) return;
  removeView(fanState.overlay);
  fanState = null;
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
function updateFanSelection(px, py, g) {
  if (!fanState) return;
  var st = fanState;
  var dx, dy, ang;
  if (st.axis === "corner") {
    dx = st.side === "left" ? px - st.pivot[0] : st.pivot[0] - px;
    dy = st.pivot[1] - py;
  } else {
    dx = st.side === "left" ? (px - st.pivot[0]) : (st.pivot[0] - px);
    dy = py - st.pivot[1];
  }
  var dist = Math.sqrt(dx * dx + dy * dy);
  var idx = -1;
  if (dist > 26) {
    ang = Math.atan2(dy, dx) * 180 / Math.PI;
    var n = st.cells.length;
    if (st.axis === "corner") {
      if (ang > 88) ang = 88;
      if (ang < 10) ang = 10;
      if (n > 1) {
        var t = (88 - ang) / 78;
        idx = Math.round(t * (n - 1));
        if (idx < 0) idx = 0;
        if (idx > n - 1) idx = n - 1;
      } else if (n === 1) idx = 0;
    } else {
      var maxAng = st.maxAng || 72;
      if (ang > maxAng) ang = maxAng;
      if (ang < -maxAng) ang = -maxAng;
      if (n > 1) {
        var t2 = (ang + maxAng) / (2 * maxAng);
        idx = Math.round(t2 * (n - 1));
        if (idx < 0) idx = 0;
        if (idx > n - 1) idx = n - 1;
      } else if (n === 1) idx = 0;
    }
  }
  if (g) g.selected = idx;
  if (st.selected === idx) return;
  var prevIdx = st.selected;
  st.selected = idx;
  if (prevIdx >= 0 && st.cells[prevIdx] && st.cells[prevIdx].view) {
    safe("fanUnsel", function () { st.cells[prevIdx].view.setTransform_([1, 0, 0, 1, 0, 0]); });
  }
  if (idx >= 0 && st.cells[idx] && st.cells[idx].view) {
    safe("fanSel", function () { st.cells[idx].view.setTransform_([1.16, 0, 0, 1.16, 0, 0]); });
  }
  if (st.label) {
    var txt = "";
    if (idx >= 0 && st.cells[idx]) txt = st.cells[idx].item.more ? "更多应用" : st.cells[idx].item.name;
    safe("fanLabel", function () { st.label.setText_(txt); st.label.setAlpha_(idx >= 0 ? 1 : 0); });
  }
  if (idx >= 0) vibrate(0);
}
function sidebarGesture(kind, g) {
  var state = g.state();
  if (kind === "tap") {
    if (state !== 3) return;
    if (fanState) { hideFan(); return; }
    showFan(sideBarSide(), sideBarTopY() + 48, "side");
    return;
  }
  if (state === 1) {
    sidebarGesture.st = { start: null, moved: false };
    var p0 = g.locationInView_(holder);
    sidebarGesture.st.start = p0 ? [Number(p0[0]), Number(p0[1])] : [0, 0];
    return;
  }
  var st = sidebarGesture.st;
  if (!st) return;
  if (state === 2) {
    var p = g.locationInView_(holder);
    if (!p) return;
    var x = Number(p[0]), y2 = Number(p[1]);
    var sx = x - st.start[0], sy = y2 - st.start[1];
    if (!st.moved && Math.sqrt(sx * sx + sy * sy) > 8) {
      st.moved = true;
      log("[魅族小窗] 侧边条展开");
      showFan(sideBarSide(), st.start[1], "side");
    }
    if (!st.moved) return;
    if (fanState) updateFanSelection(x, y2, null);
    return;
  }
  if (state === 3 || state === 4) {
    sidebarGesture.st = null;
    if (st.moved && fanState) {
      var item = null, center = null, sel = fanState.selected;
      if (state === 3 && sel >= 0 && fanState.cells[sel]) {
        item = fanState.cells[sel].item;
        center = fanState.cells[sel].center;
      }
      hideFan();
      if (item) {
        vibrate(1);
        if (item.more) openMorePanel();
        else openAppInWindow(item.bundle, "normal", center);
      }
    }
  }
}
function cornerGesture(side, g) {
  var state = g.state();
  if (state === 1) {
    cornerGesture.current = { side: side, start: null, moved: false, mode: "none", selected: -1 };
    var p0 = g.locationInView_(holder);
    cornerGesture.current.start = p0 ? [Number(p0[0]), Number(p0[1])] : [0, 0];
    log("[魅族小窗] 角标按下 " + side);
    return;
  }
  var st = cornerGesture.current;
  if (!st || st.side !== side) return;
  if (state === 2) {
    var p = g.locationInView_(holder);
    if (!p) return;
    var x = Number(p[0]), y = Number(p[1]);
    var dx = x - st.start[0], dy = y - st.start[1];
    if (!st.moved && Math.sqrt(dx * dx + dy * dy) > 10) st.moved = true;
    if (!st.moved) return;
    if (st.mode === "none") {
      st.mode = "fan";
      log("[魅族小窗] 展开扇形 " + side);
      showFan(side, null, "corner");
    }
    if (st.mode === "fan") updateFanSelection(x, y, st);
    return;
  }
  if (state === 3 || state === 4) {
    cornerGesture.current = null;
    if (st.mode === "fan" && fanState) {
      var item = null, center = null;
      if (state === 3 && st.selected >= 0 && fanState.cells[st.selected]) {
        item = fanState.cells[st.selected].item;
        center = fanState.cells[st.selected].center;
      }
      hideFan();
      log("[魅族小窗] 扇形结束 " + side + " state=" + state + " sel=" + st.selected);
      if (item) {
        vibrate(1);
        if (item.more) openMorePanel();
        else openAppInWindow(item.bundle, "normal", center);
      }
    }
  }
}
function outsideGesture(g) {
  if (g.state() !== 3) return;
  var pref = String(P("outsideTap", "单击关闭"));
  if (pref === "不关闭" || !windows.length) return;
  var top = windows[windows.length - 1];
  if (pref === "单击关闭") { closeWin(top); return; }
  var now = Date.now();
  if (outsideLastTap && now - outsideLastTap < 380) { outsideLastTap = 0; closeWin(top); }
  else outsideLastTap = now;
}
function handleGesture(win, kind, g) {
  if (!win || windows.indexOf(win) < 0) return;
  if (kind === "tap") {
    if (g.state() === 3) showWinMenu(win);
    return;
  }
  var state = g.state();
  if (state === 1) {
    win.handlePan = { dy: 0 };
    if (win.handle) safe("handleResetT", function () { win.handle.setTransform_([1, 0, 0, 1, 0, 0]); });
    return;
  }
  var hp = win.handlePan;
  if (!hp) return;
  var t = [0, 0];
  safe("handleTrans", function () { var v = g.translationInView_(holder); if (v) t = [Number(v[0]), Number(v[1])]; });
  var dy = t[1];
  if (state === 2) {
    var shift = clamp(dy * 0.45, -16, 20);
    if (win.handle) safe("handleShift", function () { win.handle.setTransform_([1, 0, 0, 1, 0, shift]); });
    return;
  }
  if (state === 3 || state === 4) {
    win.handlePan = null;
    if (win.handle) safe("handleResetT2", function () { win.handle.setTransform_([1, 0, 0, 1, 0, 0]); });
    if (state === 3 && dy <= -18) { vibrate(1); log("[魅族小窗] 横条上滑变迷你"); setMode(win, "mini", true); }
    else if (state === 3 && dy >= 24) { vibrate(1); log("[魅族小窗] 横条下滑全屏"); openAppFull(win); }
  }
}
function miniGesture(win, kind, g) {
  if (!win || windows.indexOf(win) < 0) return;
  var state = g.state();
  if (kind === "tap" || kind === "bartap") {
    if (state !== 3) return;
    if (win.justLongPressedAt && Date.now() - win.justLongPressedAt < 700) return;
    bringWindowToFront(win);
    vibrate(0);
    log("[魅族小窗] 迷你单击还原");
    setMode(win, "normal", true);
    return;
  }
  if (kind === "long") {
    if (state === 1) {
      if (win.mode !== "mini") return;
      win.longPressed = true;
      win.justLongPressedAt = Date.now();
      vibrate(2);
      showWinMenu(win);
    } else if (state === 3 || state === 4) {
      win.longPressed = false;
    }
    return;
  }
  if (kind === "drag") {
    if (state === 1) {
      win.miniDrag = { start: win.frame.slice(), out: null };
      bringWindowToFront(win);
      return;
    }
    var md = win.miniDrag;
    if (!md) return;
    var t = [0, 0];
    safe("miniTrans", function () { var v = g.translationInView_(holder); if (v) t = [Number(v[0]), Number(v[1])]; });
    if (state === 2) {
      var sc = screenRect();
      var f = [md.start[0] + t[0], md.start[1] + t[1], md.start[2], md.start[3]];
      applyFrame(win, f, "mini", false);
      syncMiniChrome(win);
      md.out = null;
      if (f[0] <= 4) md.out = "left";
      else if (f[0] + f[2] >= sc[2] - 4) md.out = "right";
      return;
    }
    if (state === 3 || state === 4) {
      win.miniDrag = null;
      if (state === 4) {
        win.miniPos = [md.start[0], md.start[1]];
        animateWin(win, md.start, "mini", null, win.frame);
        return;
      }
      if (md.out === "left" || md.out === "right") {
        win.dockSide = md.out;
        win.miniPos = [win.frame[0], win.frame[1]];
        setMode(win, "docked", false);
        vibrate(1);
        return;
      }
      var sc2 = screenRect();
      var mw = win.frame[2], mh = win.frame[3];
      var nx = clamp(win.frame[0], 8, sc2[2] - mw - 8);
      var ny = clamp(win.frame[1], 34, sc2[3] - mh - 36);
      win.miniPos = [nx, ny];
      win.miniSide = (nx + mw / 2 < sc2[2] / 2) ? "left" : "right";
      animateWin(win, [nx, ny, mw, mh], "mini", null, win.frame);
    }
  }
}
function earGesture(win, kind, g) {
  if (!win || windows.indexOf(win) < 0) return;
  var state = g.state();
  if (kind === "tap") {
    if (state !== 3) return;
    var from = win.earRect ? win.earRect.slice() : null;
    win.miniSide = win.dockSide || "right";
    setMode(win, "mini", true, null, from);
    return;
  }
  if (kind === "pan") {
    if (state === 1) { win.earSwipe = false; return; }
    if (state === 2) {
      if (win.earSwipe) return;
      var t = null;
      safe("earTrans", function () { var v = g.translationInView_(holder); if (v) t = [Number(v[0]), Number(v[1])]; });
      if (!t) return;
      var side = win.dockSide || "right";
      var inward = side === "left" ? t[0] : -t[0];
      if (inward > 24) { win.earSwipe = true; win.miniSide = side; var from2 = win.earRect ? win.earRect.slice() : null; setMode(win, "mini", true, null, from2); }
      return;
    }
    if (state === 3 || state === 4) win.earSwipe = false;
  }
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
        win.miniPos = [win.frame[0], win.frame[1]];
        setMode(win, "mini", true);
      } else {
        toast("迷你窗尺寸：" + b.value);
      }
    } else if (b.action === "mini") setMode(win, "mini", true);
    else if (b.action === "full") openAppFull(win);
    else if (b.action === "close") closeWin(win);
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
  if (!win) return;
  if (sub === "handle") { handleGesture(win, action, g); return; }
  if (sub === "mini") { miniGesture(win, action, g); return; }
  if (sub === "ear") { earGesture(win, action, g); return; }
  if (g.state() !== 3) return;
  if (sub === "minclose") { closeWin(win); return; }
}
function onGestureReal(name, g) { parseGesture(name, g); }

var inputPresenterRef = null;
var inputSceneRef = null;
function showInputPresentationView(pv) {
  if (!pv) return false;
  var kw = ensureKeyboardWindow();
  if (!kw) return false;
  var ok = false;
  safe("inputHostPv", function () {
    var sc = screenRect();
    kw.setHidden_(false);
    pv.setHidden_(false);
    pv.setTransform_([1, 0, 0, 1, 0, 0]);
    pv.setBounds_([0, 0, sc[2], sc[3]]);
    pv.setCenter_([sc[2] / 2, sc[3] / 2]);
    pv.setFrame_([0, 0, sc[2], sc[3]]);
    kw.addSubview_(pv);
    kw.bringSubviewToFront_(pv);
    ok = true;
  });
  return ok;
}
function handleInputArg(o, tag, info) {
  if (!o) return;
  var desc = "";
  safe("inputArgDesc", function () { desc = String(o); });
  info.push(tag + "=" + desc.slice(0, 110));
  var pv = null;
  safe("inputArgPv", function () {
    if (o.respondsToSelector_ && o.respondsToSelector_("presentationView")) pv = o.presentationView();
  });
  if (pv) {
    info.push(tag + ".pv=" + String(pv).slice(0, 60));
    showInputPresentationView(pv);
    return;
  }
  safe("inputArgScene", function () {
    if (!(o.respondsToSelector_ && o.respondsToSelector_("uiPresentationManager"))) return;
    var pm = o.uiPresentationManager();
    if (!pm) return;
    var p = null;
    safe("inputMakeP", function () {
      p = pm.call("createPresenterWithIdentifier:priority:", "meizu.input." + Date.now(), 0);
    });
    if (!p) safe("inputMakeP2", function () {
      p = pm.call("createPresenterWithIdentifier:", "meizu.input." + Date.now());
    });
    if (!p) return;
    safe("inputActP", function () { p.activate(); });
    var v = null;
    safe("inputScPv", function () { v = p.presentationView(); });
    info.push(tag + ".scenePv=" + String(v).slice(0, 60));
    if (v) {
      inputPresenterRef = p;
      inputSceneRef = o;
      showInputPresentationView(v);
    }
  });
  safe("inputArgView", function () {
    if (!(o.respondsToSelector_ && o.respondsToSelector_("view"))) return;
    var v = o.view();
    if (!v) return;
    info.push(tag + ".view=" + String(v).slice(0, 50));
    var w = null;
    safe("inputArgVWin", function () { w = v.window(); });
    if (w) {
      safe("inputArgVWinLvl", function () { w.setWindowLevel_(3500); });
      info.push(tag + ".viewWin=" + String(w).slice(0, 50));
    }
  });
  safe("inputArgWindow", function () {
    if (!(o.respondsToSelector_ && o.respondsToSelector_("window"))) return;
    var w = o.window();
    if (!w) return;
    safe("inputArgWinLvl", function () { w.setWindowLevel_(3500); });
    info.push(tag + ".win=" + String(w).slice(0, 50));
  });
}
hook("SBInputUISceneController", "scenePresenter:didPresentScene:", function (self, orig, a, b) {
  try { orig(a, b); } catch (e) {}
  try {
    var info = [];
    handleInputArg(a, "a", info);
    handleInputArg(b, "b", info);
    log("[魅族小窗] 输入法场景 " + info.join(" | "));
  } catch (e) { log("[魅族小窗] 输入法 hook err: " + e); }
});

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
  bringFront(overlay);
  orderOverlays();
  popIn(card, 0.9);
  menuState = { win: win, overlay: overlay, card: card, cardRect: [x, y, mw, mh], buttons: buttons };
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
  hideFan();
  hideMorePanel();
  hideMenu();
  closeAllWins();
  if (outsideView) setHidden(outsideView, true);
  refreshCornerVisibility();
  log("[魅族小窗] 已停用");
}
var tickCount = 0;
function tick() {
  if (!active) return;
  if (!holder) {
    if (ensureHost()) {
      updateOutside();
      orderOverlays();
    }
  }
  applyOrientation(false);
  refreshCornerVisibility();
  tickCount++;
  for (var wi = 0; wi < windows.length; wi++) {
    if (tickCount % 2 === 0 && windows[wi].scene) setSceneForeground(windows[wi].scene, true);
    rebuildWinLayers(windows[wi]);
    var kvs = windows[wi].keyboardViews;
    if (kvs && kvs.length && keyboardWindow) {
      safe("kbTickShow", function () { keyboardWindow.setHidden_(false); });
      for (var kvi = 0; kvi < kvs.length; kvi++) {
        safe("kbTickLayout", function (kv) {
          return function () {
            var sc = screenRect();
            kv.setHidden_(false);
            kv.setTransform_([1, 0, 0, 1, 0, 0]);
            kv.setBounds_([0, 0, sc[2], sc[3]]);
            kv.setCenter_([sc[2] / 2, sc[3] / 2]);
            kv.setFrame_([0, 0, sc[2], sc[3]]);
            kv.setNeedsLayout_();
            kv.layoutIfNeeded_();
          };
        }(kvs[kvi]));
      }
    }
  }
  checkDbg();
}

onSwitch(function (on) {
  switchOn = !!on;
  applyActive();
});
onPrefs(function () {
  if (!switchOn || !P("enabled", true)) { if (active) disableAll(); return; }
  if (!active) active = true;
  if (ensureHost()) {
    refreshCornerVisibility();
    updateOutside();
    orderOverlays();
    for (var i = 0; i < windows.length; i++) updateChrome(windows[i], windows[i].mode);
  }
  checkDbg();
});
lastDbg = String(P("dbg", ""));
after(1.0, function () { applyActive(); });
tickTimer = every(0.5, tick);
