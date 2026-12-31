// 魅族小窗全手势 (Meizu Freeform) for jinsb
// 自研轻量小窗容器：直接用 SpringBoard 的 UIScenePresentationManager 托管 App 画面，
// 不再使用 MilkyWay 的 MWWindowView，也不依赖 MilkyWay 开关。
// 手势全部走原生 UIGestureRecognizer；动画用原生 UIView 动画；JS 只在状态变化时调用少量 SpringBoard 方法。

var active = false;
var switchOn = true;
var hostWindow = null;
var holder = null;
var outsideView = null;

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

var GESTURE_TARGET = "SBCaptureHardwareButton";
var GESTURE_ACTION = "_captureButtonGestureRecognizerAction:";
var TAG_OUTSIDE = 202;
var TAG_MORE = 700;
var TAG_MENU = 701;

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
function screenRect() {
  return safe("screen", function () {
    var b = C("UIScreen").mainScreen().bounds();
    return [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])];
  }, [0, 0, 393, 852]);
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
  try { var all = x.allObjects(); if (Array.isArray(all)) return all; } catch (e) {}
  return [];
}
function animateNative(duration, curve, fn) {
  var UIView = C("UIView");
  var began = false;
  try {
    if (UIView) {
      UIView.call("beginAnimations:context:", null, null);
      UIView.call("setAnimationDuration:", duration);
      UIView.call("setAnimationCurve:", curve);
      UIView.call("setAnimationBeginsFromCurrentState:", true);
      began = true;
    }
  } catch (e) { began = false; }
  try { fn(); } finally {
    if (began) { try { UIView.call("commitAnimations"); } catch (e) {} }
  }
}
function lerpRect(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t
  ];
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
function ensureHost() {
  if (!active || !switchOn) return false;
  if (holder) return true;
  var sc = screenRect();
  var app = C("UIApplication");
  var scene = safe("hostScene", function () {
    return app.sharedApplication().windowSceneManager().embeddedDisplayWindowScene();
  }, null);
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
  safe("hostSetup", function () {
    h.setFrame_(sc);
    h.setWindowLevel_(1999);
    h.setBackgroundColor_(clearColor());
    h.setHidden_(false);
    whenGone(h, "setHidden:", 1);
  });
  holder = h;
  outsideView = uiView(sc, null, 0);
  if (outsideView) {
    safe("outsideSetup", function () {
      outsideView.setBackgroundColor_(clearColor());
      outsideView.setUserInteractionEnabled_(true);
      outsideView.setHidden_(true);
    });
    addGesture("UITapGestureRecognizer", "meizu.outside", outsideView);
    holder.addSubview_(outsideView);
  }
  buildCornerHits();
  refreshCornerVisibility();
  if (!errLogged.hostReady) {
    errLogged.hostReady = true;
    log("[魅族小窗] 宿主就绪（自研 presenter 引擎，无 MilkyWay 依赖）");
  }
  return true;
}

// 边角触发区：沿圆角弧线排布的 5 个小方块，每个带原生 pan 手势
function buildCornerHits() {
  if (!holder || cornerHits.length) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var R = 56, rad = 42, sideLen = 24;
  var angles = [104, 120, 136, 152, 166];
  for (var i = 0; i < angles.length; i++) {
    var a = angles[i] * Math.PI / 180;
    var px = R + rad * Math.cos(a);
    var py = h - R + rad * Math.sin(a);
    var fl = [clamp(px - sideLen / 2, 0, w - sideLen), clamp(py - sideLen / 2, 0, h - sideLen), sideLen, sideLen];
    var fr = [w - fl[0] - sideLen, fl[1], sideLen, sideLen];
    addCornerHit(fl, "L");
    addCornerHit(fr, "R");
  }
}
function addCornerHit(frame, side) {
  var v = uiView(frame, null, 0);
  if (!v) return;
  safe("cornerHit", function () {
    v.setBackgroundColor_(clearColor());
    v.setUserInteractionEnabled_(true);
  });
  addGesture("UIPanGestureRecognizer", "meizu.corner." + side, v);
  holder.addSubview_(v);
  cornerHits.push({ view: v, side: side });
}
function refreshCornerVisibility() {
  var left = active && !!P("cornerLeft", true);
  var right = active && !!P("cornerRight", true);
  for (var i = 0; i < cornerHits.length; i++) {
    var h = cornerHits[i];
    var show = h.side === "L" ? left : right;
    safe("cornerVis", function (v, s) { return function () { v.setHidden_(!s); }; }(h.view, show));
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
  if (fanState && fanState.overlay) bringFront(fanState.overlay);
  if (moreState && moreState.overlay) bringFront(moreState.overlay);
  if (menuState && menuState.overlay) bringFront(menuState.overlay);
}

// ---------------- 窗口几何 / 动画 ----------------
function sceneSize(scene) {
  var sz = null;
  safe("sceneSize", function () {
    var f = scene.settings().frame();
    if (f && Number(f[2]) > 0 && Number(f[3]) > 0) sz = [Number(f[2]), Number(f[3])];
  });
  if (!sz) { var sc = screenRect(); sz = [sc[2], sc[3]]; }
  return sz;
}
function bubbleWidth() {
  var sc = screenRect();
  var k = String(P("bubbleSize", "中"));
  var base = k === "小" ? 112 : (k === "大" ? 172 : 142);
  return Math.round(base * sc[2] / 402);
}
function computeFrames(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var nw = Math.round(w * 0.82);
  var nh = Math.round(nw * aspect);
  if (nh > h * 0.76) { nh = Math.round(h * 0.76); nw = Math.round(nh / aspect); }
  var nx = Math.round((w - nw) / 2);
  var ny = Math.round(h * 0.48 - nh / 2);
  if (ny < 60) ny = 60;
  var mw;
  if (win.sizeKey) {
    var base = win.sizeKey === "小" ? 112 : (win.sizeKey === "大" ? 172 : 142);
    mw = Math.round(base * w / 402);
  } else {
    mw = bubbleWidth();
  }
  var mh = Math.round(mw * aspect);
  if (mh > h * 0.42) { mh = Math.round(h * 0.42); mw = Math.round(mh / aspect); }
  if (!win.miniPos) win.miniPos = [w - mw - 16, Math.round(h * 0.60)];
  var mx = clamp(win.miniPos[0], 8, w - mw - 8);
  var my = clamp(win.miniPos[1], 50, h - mh - 70);
  return {
    normal: [nx, ny, nw, nh],
    mini: [mx, my, mw, mh],
    full: [0, 0, w, h]
  };
}
function layoutContent(win, boxW, boxH) {
  if (!win || !win.pview) return;
  var sw = win.sceneSize[0], sh = win.sceneSize[1];
  if (!(sw > 0 && sh > 0 && boxW > 0 && boxH > 0)) return;
  safe("layoutContent", function () {
    win.pview.setBounds_([0, 0, sw, sh]);
    win.pview.setCenter_([boxW / 2, boxH / 2]);
    win.pview.setTransform_([boxW / sw, 0, 0, boxH / sh, 0, 0]);
  });
}
function applyFrame(win, f, mode, final) {
  if (!win || !win.box) return;
  win.frame = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
  if (win.mode !== "docked") {
    safe("boxFrame", function () {
      win.box.setFrame_(win.frame);
      win.box.setTransform_([1, 0, 0, 1, 0, 0]);
    });
  }
  if (win.miniOverlay) {
    var miniHide = (mode !== "mini");
    if (win.miniHidden !== miniHide) {
      win.miniHidden = miniHide;
      safe("miniVis", function () { win.miniOverlay.setHidden_(miniHide); });
    }
  }
  var radius = mode === "mini" ? 22 : (mode === "full" ? 0 : 26);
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
  if (win.box) safe("animRemove", function () { win.box.layer().removeAllAnimations(); });
  win.chromeToken = (win.chromeToken || 0) + 1;
}
// 原生 UIView 动画：先把盒子落到最终 frame/内容布局，再用 layer transform 从起始矩形弹到最终矩形。
function animateWin(win, to, mode, done, fromRect) {
  if (!win || !win.box) return;
  var from = (fromRect && fromRect.length === 4) ? [fromRect[0], fromRect[1], fromRect[2], fromRect[3]] : win.frame.slice();
  stopAnim(win);
  hideChrome(win);
  applyFrame(win, to, mode, true);
  var fw = to[2], fh = to[3];
  var animating = false;
  var sx = 1, sy = 1, tx = 0, ty = 0;
  if (fw > 0 && fh > 0) {
    sx = from[2] / fw; sy = from[3] / fh;
    tx = (from[0] + from[2] / 2) - (to[0] + to[2] / 2);
    ty = (from[1] + from[3] / 2) - (to[1] + to[3] / 2);
    if (!(Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002 && Math.abs(tx) < 0.5 && Math.abs(ty) < 0.5)) animating = true;
  }
  var token = win.chromeToken;
  if (animating) {
    safe("previewSet", function () { win.box.setTransform_([sx, 0, 0, sy, tx, ty]); });
    animateNative(0.34, 2, function () {
      safe("previewAnim", function () { win.box.setTransform_([1, 0, 0, 1, 0, 0]); });
    });
    after(0.30, function () {
      if (windows.indexOf(win) >= 0 && win.chromeToken === token && win.mode === mode) updateChrome(win, win.mode);
    });
  } else {
    updateChrome(win, mode);
  }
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
function ensureChrome(win) {
  if (win.chromeViews) return;
  var views = [];
  win.handle = makeChromeView([0, 0, 108, 30], "拖动切换", white(0.96));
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
  win.fullRestore = makeChromeView([0, 0, 66, 32], "还原", white(0.96), 16);
  win.fullMini = makeChromeView([0, 0, 66, 32], "迷你", white(0.96), 16);
  win.fullClose = makeChromeView([0, 0, 66, 32], "关闭", rgb(1.0, 0.45, 0.45, 1), 16);
  if (win.fullRestore) { addGesture("UITapGestureRecognizer", "meizu.fullrestore." + win.id, win.fullRestore); views.push(win.fullRestore); }
  if (win.fullMini) { addGesture("UITapGestureRecognizer", "meizu.fullmini." + win.id, win.fullMini); views.push(win.fullMini); }
  if (win.fullClose) { addGesture("UITapGestureRecognizer", "meizu.fullclose." + win.id, win.fullClose); views.push(win.fullClose); }
  win.chromeViews = views;
  win._chromeShow = [false, false, false, false, false];
}
function hideChrome(win) {
  if (!win || !win.chromeViews) return;
  for (var i = 0; i < win.chromeViews.length; i++) {
    if (win._chromeShow && win._chromeShow[i]) {
      win._chromeShow[i] = false;
      safe("hideChrome", function (v) { return function () { v.setHidden_(true); }; }(win.chromeViews[i]));
    }
  }
}
function updateChrome(win, mode) {
  if (!win || !holder || !active) return;
  ensureChrome(win);
  var sc = screenRect(), w = sc[2], h = sc[3];
  var show = [false, false, false, false, false];
  var frames = [null, null, null, null, null];
  if (switchOn && P("enabled", true)) {
    if (mode === "normal") {
      show[0] = true;
      var hx = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - 54), 8, w - 116);
      var hy = win.frame[1] + win.frame[3] + 6;
      if (hy + 30 > h - 10) hy = h - 42;
      frames[0] = [hx, hy, 108, 30];
    } else if (mode === "mini") {
      show[1] = true;
      frames[1] = [clamp(win.frame[0] + win.frame[2] - 30, 2, w - 30), clamp(win.frame[1] + 4, 2, h - 30), 28, 28];
    } else if (mode === "full") {
      show[2] = show[3] = show[4] = true;
      var total = 66 * 3 + 8 * 2;
      var bx = Math.round((w - total) / 2), by = 64;
      frames[2] = [bx, by, 66, 32];
      frames[3] = [bx + 74, by, 66, 32];
      frames[4] = [bx + 148, by, 66, 32];
    }
  }
  for (var i = 0; i < win.chromeViews.length; i++) {
    var v = win.chromeViews[i];
    if (!v) continue;
    if (frames[i] && show[i]) safe("chromePos", function (vv, ff) { return function () { vv.setFrame_(ff); }; }(v, frames[i]));
    if (win._chromeShow[i] !== show[i]) {
      win._chromeShow[i] = show[i];
      safe("chromeVis", function (vv, ss) { return function () { vv.setHidden_(!ss); if (ss) holder.bringSubviewToFront_(vv); }; }(v, show[i]));
    } else if (show[i]) {
      bringFront(v);
    }
  }
}
function removeChrome(win) {
  if (!win || !win.chromeViews) return;
  for (var i = 0; i < win.chromeViews.length; i++) removeView(win.chromeViews[i]);
  win.chromeViews = null;
  win._chromeShow = null;
  win.handle = null; win.miniClose = null; win.fullRestore = null; win.fullMini = null; win.fullClose = null;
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
  y = clamp(y, 70, h - eh - 90);
  var x = side === "left" ? 0 : w - ew;
  win.earRect = [x, y, ew, eh];
  safe("earFrame", function () { win.earView.setFrame_([x, y, ew, eh]); });
  if (win.earArrow) safe("earArrow", function () { win.earArrow.setText_(side === "left" ? "›" : "‹"); });
  if (win.earIcon) {
    var img = iconFor(win.bundle);
    if (img) safe("earImg", function () { win.earIcon.setImage_(img); });
  }
  safe("earShow", function () { win.earView.setHidden_(false); holder.bringSubviewToFront_(win.earView); });
  orderOverlays();
}

// ---------------- 外部遮罩 / 模式切换 ----------------
function updateOutside() {
  if (!outsideView) return;
  var anyOpen = false;
  for (var i = 0; i < windows.length; i++) if (windows[i].mode !== "docked") anyOpen = true;
  var pref = String(P("outsideTap", "单击关闭"));
  var show = active && anyOpen && pref !== "不关闭";
  safe("outsideVis", function () { outsideView.setHidden_(!show); });
  if (show) orderOverlays();
}
function updateWindowFrameForMode(win, mode) {
  var fr = computeFrames(win);
  return fr[mode] || fr.normal;
}
function setMode(win, mode, animate, done, fromRect) {
  if (!win || windows.indexOf(win) < 0) return;
  if (!holder) return;
  var oldMode = win.mode;
  if (oldMode === mode) {
    var f0 = updateWindowFrameForMode(win, mode);
    if (animate) animateWin(win, f0, mode, done, fromRect);
    else { stopAnim(win); applyFrame(win, f0, mode, true); updateChrome(win, mode); if (done) done(); }
    return;
  }
  if (oldMode === "mini") {
    var scm = screenRect();
    win.miniPos = [
      clamp(win.frame[0], 8, scm[2] - win.frame[2] - 8),
      clamp(win.frame[1], 50, scm[3] - win.frame[3] - 70)
    ];
  }
  if (mode === "docked") {
    stopAnim(win);
    var ssc = screenRect();
    var dmw = win.frame[2], dmh = win.frame[3];
    win.dockSide = win.dockSide || (win.frame[0] + win.frame[2] / 2 < ssc[2] / 2 ? "left" : "right");
    var dfy = clamp(win.frame[1], 70, ssc[3] - dmh - 70);
    win.miniPos = [win.dockSide === "left" ? 10 : ssc[2] - dmw - 10, dfy];
    win.frame = [win.miniPos[0], dfy, dmw, dmh];
    win.mode = "docked";
    hideChrome(win);
    safe("dockHide", function () { win.box.setHidden_(true); });
    showEar(win);
    updateOutside();
    orderOverlays();
    return;
  }
  if (oldMode === "docked") {
    if (win.earView) safe("earHide", function () { win.earView.setHidden_(true); });
    safe("boxShow", function () { win.box.setHidden_(false); });
  }
  win.mode = mode;
  var target = updateWindowFrameForMode(win, mode);
  if (win.earView) safe("earHide2", function () { win.earView.setHidden_(true); });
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
    scene.updateSettings_withTransitionContext_(settings, null);
  });
}
function frontmostBundle() {
  var b = safe("front1", function () {
    var app = C("UIApplication").sharedApplication()._accessibilityFrontMostApplication();
    if (app) {
      var bid = app.bundleIdentifier();
      if (bid) return String(bid);
      var did = app.displayIdentifier();
      if (did) return String(did);
    }
    return null;
  }, null);
  return b;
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
      else if (mode === "mini" && exist.mode !== "mini") setMode(exist, "mini", true);
      else if (mode === "normal" && exist.mode === "mini") setMode(exist, "normal", true);
      return;
    }
  }
  if (pendingOpens[bundle]) return;
  if (windows.length >= 2) closeWin(windows[0]);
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
    var presenter = safe("createPresenter", function () {
      return scene.uiPresentationManager().call("createPresenterWithIdentifier:", "com.wubarlynn.meizu." + winId);
    }, null);
    if (!presenter) {
      if (forward) setSceneForeground(scene, false);
      log("[魅族小窗] 无法创建 presenter: " + bundle);
      removeView(box);
      return;
    }
    safe("presenterActivate", function () { presenter.activate(); });
    var pview = safe("presentationView", function () { return presenter.presentationView(); }, null);
    if (!pview) {
      safe("presenterFail", function () { presenter.deactivate(); presenter.invalidate(); });
      if (forward) setSceneForeground(scene, false);
      log("[魅族小窗] 无法取得 presentationView: " + bundle);
      removeView(box);
      return;
    }
    safe("presentContext", function () {
      if (!pview.respondsToSelector_("setCurrentPresentationContext:")) return;
      var ctx = presenter.presentationContext().mutableCopy();
      if (ctx.respondsToSelector_("setAppearanceStyle:")) ctx.setAppearanceStyle_(2); // 实时内容
      if (ctx.respondsToSelector_("setBackgroundColorWhileNotHosting:")) ctx.setBackgroundColorWhileNotHosting_(clearColor());
      pview.setCurrentPresentationContext_(ctx);
    });
    box.addSubview_(pview);
    var win = {
      id: winId,
      bundle: bundle,
      scene: scene,
      sceneSize: sz,
      aspect: sz[1] / sz[0],
      box: box,
      pview: pview,
      presenter: presenter,
      forward: forward,
      miniOverlay: null,
      mode: initialMode || "normal",
      frame: [0, 0, 0, 0],
      miniPos: null,
      sizeKey: null,
      earView: null,
      earIcon: null,
      earArrow: null,
      earRect: null,
      dockSide: null,
      appliedRadius: null,
      miniHidden: null,
      chromeViews: null,
      _chromeShow: null,
      chromeToken: 0,
      lastTapAt: 0,
      tapToken: 0,
      justLongPressedAt: 0,
      handleDrag: null,
      miniDrag: null,
      longPressed: false
    };
    // 迷你窗触控层：盖住缩略画面，接管单击 / 双击 / 拖动 / 长按
    var ov = uiView([0, 0, sz[0], sz[1]], null, 0);
    if (ov) {
      safe("miniOverlayUI", function () {
        ov.setBackgroundColor_(clearColor());
        ov.setUserInteractionEnabled_(true);
        ov.setAutoresizingMask_(63);
        ov.setHidden_(true);
      });
      addGesture("UITapGestureRecognizer", "meizu.mini.tap." + winId, ov);
      addGesture("UIPanGestureRecognizer", "meizu.mini.pan." + winId, ov);
      addGesture("UILongPressGestureRecognizer", "meizu.mini.long." + winId, ov, function (g) {
        safe("longCfg", function () { g.setMinimumPressDuration_(0.45); });
      });
      box.addSubview_(ov);
      win.miniOverlay = ov;
    }
    holder.addSubview_(box);
    windows.push(win);
    var frameSet = computeFrames(win);
    var finalFrame = frameSet[win.mode] || frameSet.normal;
    var sc = screenRect();
    var startFrame;
    if (win.mode === "normal") {
      if (origin && origin.length >= 2) {
        var ss = 44;
        startFrame = [origin[0] - ss / 2, origin[1] - ss / 2, ss, ss];
      } else {
        startFrame = [
          finalFrame[0] + finalFrame[2] * 0.18,
          finalFrame[1] + finalFrame[3] * 0.18,
          finalFrame[2] * 0.64,
          finalFrame[3] * 0.64
        ];
      }
    } else if (win.mode === "mini") {
      startFrame = [0, 0, sc[2], sc[3]];
    } else {
      startFrame = finalFrame.slice();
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
  if (win.presenter) {
    safe("presenterStop", function () { win.presenter.deactivate(); win.presenter.invalidate(); });
  }
  if (win.box) removeView(win.box);
  var fm = frontmostBundle();
  if (win.forward && win.scene && fm !== win.bundle) setSceneForeground(win.scene, false);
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
  var title = uiLabel([18, 14, cw - 100, 28], "选择应用", 17, white(0.96), 0);
  if (title) s.card.addSubview_(title);
  var closeV = uiView([cw - 52, 12, 38, 32], white(0.14), 14);
  if (closeV) {
    closeV.setUserInteractionEnabled_(false);
    closeV.addSubview_(uiLabel([0, 0, 38, 32], "×", 20, white(0.9), 1));
    s.card.addSubview_(closeV);
    s.closeRect = [cx + cw - 52, cy + 12, 38, 32];
  }
  var total = s.apps.length;
  var pageSize = s.pageSize;
  var pages = Math.max(1, Math.ceil(total / pageSize));
  if (s.page >= pages) s.page = pages - 1;
  if (s.page < 0) s.page = 0;
  var cols = 4, rows = 4;
  var margin = 12;
  var gridW = cw - margin * 2;
  var cellW = gridW / cols;
  var startY = 56;
  var cellH = Math.min(92, (ch - startY - 58) / rows);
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
    var sz = Math.min(54, cellW - 22);
    var tile = makeAppTile(app.id, sz);
    if (tile) {
      setFrameSafe(tile, [(cellW - sz) / 2, 6, sz, sz]);
      safe("cellAdd", function () { cell.addSubview_(tile); });
    }
    var nm = app.name.length > 8 ? app.name.substring(0, 8) : app.name;
    var lb = uiLabel([3, sz + 8, cellW - 6, 16], nm, 11, white(0.86), 1);
    if (lb) cell.addSubview_(lb);
    s.card.addSubview_(cell);
    s.cells.push({ id: app.id, name: app.name, rect: [x, y, cellW, cellH] });
  }
  if (!total) {
    var empty = uiLabel([10, 120, cw - 20, 24], "没有读取到已安装应用", 14, white(0.7), 1);
    if (empty) s.card.addSubview_(empty);
  }
  if (pages > 1) {
    var by = ch - 46;
    var prevV = uiView([14, by, 64, 34], white(0.14), 14);
    var nextV = uiView([cw - 78, by, 64, 34], white(0.14), 14);
    if (prevV) {
      prevV.setUserInteractionEnabled_(false);
      prevV.addSubview_(uiLabel([0, 0, 64, 34], "‹ 上页", 13, white(0.92), 1));
      s.card.addSubview_(prevV);
      s.prevRect = [cx + 14, cy + by, 64, 34];
    }
    if (nextV) {
      nextV.setUserInteractionEnabled_(false);
      nextV.addSubview_(uiLabel([0, 0, 64, 34], "下页 ›", 13, white(0.92), 1));
      s.card.addSubview_(nextV);
      s.nextRect = [cx + cw - 78, cy + by, 64, 34];
    }
    var pg = uiLabel([(cw - 120) / 2, by, 120, 34], (s.page + 1) + " / " + pages, 13, white(0.86), 1);
    if (pg) s.card.addSubview_(pg);
  }
}
function openMorePanel() {
  if (!active || !holder) return;
  hideFan(); hideMenu();
  var apps = getAllApps();
  var sc = screenRect(), w = sc[2], h = sc[3];
  var overlay = uiView(sc, black(0.42), 0);
  if (!overlay) return;
  safe("moreOverlayUI", function () { overlay.setUserInteractionEnabled_(true); });
  addGesture("UITapGestureRecognizer", "meizu.more", overlay);
  var cw = Math.min(w - 24, 366);
  var ch = Math.min(h - 150, 556);
  var cx = Math.round((w - cw) / 2);
  var cy = Math.round((h - ch) / 2);
  var card = uiView([cx, cy, cw, ch], rgb(0.11, 0.11, 0.14, 0.97), 28);
  if (!card) { removeView(overlay); return; }
  safe("cardUI", function () { card.setUserInteractionEnabled_(false); });
  overlay.addSubview_(card);
  moreState = {
    overlay: overlay, card: card, apps: apps, page: 0, pageSize: 16,
    cells: [], closeRect: null, prevRect: null, nextRect: null,
    cardRect: [cx, cy, cw, ch]
  };
  renderMorePanel();
  holder.addSubview_(overlay);
  bringFront(overlay);
  orderOverlays();
  log("[魅族小窗] 打开应用列表");
}
function hideMorePanel() {
  if (!moreState) return;
  removeView(moreState.overlay);
  moreState = null;
}

// ---------------- 扇形快捷菜单 ----------------
function fanAppsList() {
  var raw = String(P("fanApps", "com.tencent.xin,com.tencent.mqq,com.netease.cloudmusic,com.ss.iphone.ugc.Aweme,com.xingin.xhs,com.taobao.taobao"));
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
function showFan(side) {
  hideFan();
  if (!holder || !active) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var items = fanAppsList();
  var n = items.length;
  var overlay = uiView(sc, black(0.16), 0);
  if (!overlay) return;
  safe("fanUI", function () { overlay.setUserInteractionEnabled_(false); });
  var pivotX = side === "left" ? 18 : w - 18;
  var pivotY = h - 18;
  var R = Math.min(214, Math.max(150, w * 0.54));
  var angTop = 88, angBottom = 10;
  var cells = [];
  var label = uiLabel([side === "left" ? 16 : w - 196, h - 258, 180, 22], "", 14, white(0.95), side === "left" ? 0 : 2);
  if (label) overlay.addSubview_(label);
  for (var i = 0; i < n; i++) {
    var ang = n <= 1 ? 50 : angTop - (i * (angTop - angBottom) / (n - 1));
    var rad = ang * Math.PI / 180;
    var cxp = pivotX + (side === "left" ? 1 : -1) * R * Math.cos(rad);
    var cyp = pivotY - R * Math.sin(rad);
    var sz = 50;
    var tile;
    if (items[i].more) {
      tile = uiView([0, 0, sz, sz], rgb(0.16, 0.16, 0.19, 0.95), sz / 2);
      if (tile) {
        tile.setUserInteractionEnabled_(false);
        tile.addSubview_(uiLabel([0, 0, sz, sz], "更多", 13, white(0.95), 1));
      }
    } else {
      tile = makeRoundIcon(items[i].bundle, sz);
    }
    if (!tile) continue;
    safe("fanTile", function () {
      tile.setUserInteractionEnabled_(false);
      tile.setAlpha_(0);
      tile.setTransform_([0.25, 0, 0, 0.25, 0, 0]);
    });
    setFrameSafe(tile, [cxp - sz / 2, cyp - sz / 2, sz, sz]);
    safe("fanAdd", function () { overlay.addSubview_(tile); });
    cells.push({
      view: tile, item: items[i], center: [cxp, cyp],
      rect: [cxp - sz / 2, cyp - sz / 2, sz, sz]
    });
  }
  holder.addSubview_(overlay);
  bringFront(overlay);
  orderOverlays();
  fanState = { overlay: overlay, side: side, items: items, cells: cells, selected: -1, pivot: [pivotX, pivotY], label: label };
  // 原生弹出动画
  animateNative(0.28, 2, function () {
    for (var j = 0; j < cells.length; j++) {
      (function (v) {
        safe("fanAnim", function () {
          v.setTransform_([1, 0, 0, 1, 0, 0]);
          v.setAlpha_(1);
        });
      })(cells[j].view);
    }
  });
}
function hideFan() {
  if (!fanState) return;
  removeView(fanState.overlay);
  fanState = null;
}
function updateFanSelection(px, py, g) {
  if (!fanState) return;
  var st = fanState;
  var dx = (st.side === "left" ? px - st.pivot[0] : st.pivot[0] - px);
  var dy = st.pivot[1] - py;
  var dist = Math.sqrt(dx * dx + dy * dy);
  var idx = -1;
  if (dist > 26) {
    var ang = Math.atan2(dy, dx) * 180 / Math.PI;
    var n = st.cells.length;
    if (n > 1) {
      if (ang > 88) ang = 88;
      if (ang < 10) ang = 10;
      var t = (88 - ang) / 78;
      idx = Math.round(t * (n - 1));
      if (idx < 0) idx = 0;
      if (idx > n - 1) idx = n - 1;
    } else if (n === 1) idx = 0;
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
function cornerGesture(side, g) {
  var state = g.state();
  if (state === 1) {
    cornerGesture.current = { side: side, start: null, moved: false, mode: "none", selected: -1 };
    var p0 = g.locationInView_(holder);
    cornerGesture.current.start = p0 ? [Number(p0[0]), Number(p0[1])] : [0, 0];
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
      showFan(side);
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
    win.handleDrag = { start: win.frame.slice(), mode: null, rect: null };
    hideChrome(win);
    return;
  }
  var hd = win.handleDrag;
  if (!hd) return;
  var t = null;
  safe("handleTrans", function () { var v = g.translationInView_(holder); if (v) t = [Number(v[0]), Number(v[1])]; });
  if (!t) t = [0, 0];
  var dy = t[1];
  if (state === 2) {
    var fr = computeFrames(win);
    var mode, rect, total, prog;
    if (dy < 0) {
      mode = "mini";
      total = Math.max(80, hd.start[3] * 0.34);
      prog = clamp(-dy / total, 0, 1);
      rect = lerpRect(hd.start, fr.mini, 1 - Math.pow(1 - prog, 2));
    } else {
      mode = "full";
      total = Math.max(120, screenRect()[3] * 0.34);
      prog = clamp(dy / total, 0, 1);
      rect = lerpRect(hd.start, fr.full, 1 - Math.pow(1 - prog, 2));
    }
    hd.mode = mode; hd.rect = rect;
    var sx = rect[2] / hd.start[2], sy = rect[3] / hd.start[3];
    var tx = (rect[0] + rect[2] / 2) - (hd.start[0] + hd.start[2] / 2);
    var ty = (rect[1] + rect[3] / 2) - (hd.start[1] + hd.start[3] / 2);
    safe("handlePreview", function () { win.box.setTransform_([sx, 0, 0, sy, tx, ty]); });
    return;
  }
  if (state === 3 || state === 4) {
    win.handleDrag = null;
    var start = hd.start, targetMode = hd.mode, fromRect = hd.rect || start;
    if (state === 4 || !targetMode) {
      animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null, fromRect);
      return;
    }
    if (targetMode === "mini") {
      if (-dy > 26) { setMode(win, "mini", true, null, fromRect); vibrate(1); }
      else animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null, fromRect);
    } else {
      if (dy > 28) { setMode(win, "full", true, null, fromRect); vibrate(1); }
      else animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null, fromRect);
    }
  }
}
function miniGesture(win, kind, g) {
  if (!win || windows.indexOf(win) < 0) return;
  var state = g.state();
  if (kind === "tap") {
    if (state !== 3) return;
    if (win.justLongPressedAt && Date.now() - win.justLongPressedAt < 700) return;
    bringWindowToFront(win);
    var now = Date.now();
    if (win.lastTapAt && now - win.lastTapAt < 340) {
      win.lastTapAt = 0;
      win.tapToken++;
      vibrate(1);
      setMode(win, "full", true);
    } else {
      win.lastTapAt = now;
      var tok = ++win.tapToken;
      after(0.30, function () {
        if (!active) return;
        if (win.tapToken === tok && win.lastTapAt === now && windows.indexOf(win) >= 0) {
          win.lastTapAt = 0;
          if (win.mode === "mini") setMode(win, "normal", true);
        }
      });
    }
    return;
  }
  if (kind === "long") {
    if (state === 1) {
      if (win.mode !== "mini") return;
      win.longPressed = true;
      win.justLongPressedAt = Date.now();
      win.tapToken++;
      vibrate(2);
      showWinMenu(win);
    } else if (state === 3 || state === 4) {
      win.longPressed = false;
    }
    return;
  }
  // pan
  if (kind === "pan") {
    if (win.longPressed) return;
    if (state === 1) {
      win.tapToken++;
      hideChrome(win);
      win.miniDrag = { start: win.frame.slice(), out: null };
      bringWindowToFront(win);
      return;
    }
    var md = win.miniDrag;
    if (!md) return;
    var t = null;
    safe("miniTrans", function () { var v = g.translationInView_(holder); if (v) t = [Number(v[0]), Number(v[1])]; });
    if (!t) t = [0, 0];
    if (state === 2) {
      var sc = screenRect();
      var f = [md.start[0] + t[0], md.start[1] + t[1], md.start[2], md.start[3]];
      applyFrame(win, f, "mini", false);
      md.out = null;
      if (f[0] <= 3) md.out = "left";
      else if (f[0] + f[2] >= sc[2] - 3) md.out = "right";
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
      var nx = clamp(win.frame[0], 10, sc2[2] - mw - 10);
      var ny = clamp(win.frame[1], 50, sc2[3] - mh - 70);
      if (nx < 26) nx = 10;
      if (nx > sc2[2] - mw - 26) nx = sc2[2] - mw - 10;
      win.miniPos = [nx, ny];
      animateWin(win, [nx, ny, mw, mh], "mini", null, win.frame);
    }
  }
}
function earGesture(win, kind, g) {
  if (!win || windows.indexOf(win) < 0) return;
  var state = g.state();
  if (kind === "tap") {
    if (state === 3) setMode(win, "mini", true);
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
      if (inward > 24) { win.earSwipe = true; setMode(win, "mini", true); }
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
      if (win.mode === "docked") setMode(win, "mini", false);
      else setMode(win, "mini", true);
    } else if (b.action === "mini") setMode(win, "mini", true);
    else if (b.action === "full") setMode(win, "full", true);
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
  if (sub === "fullrestore") { setMode(win, "normal", true); return; }
  if (sub === "fullmini") { setMode(win, "mini", true); return; }
  if (sub === "fullclose") { closeWin(win); return; }
}

// 注意：手势名实际是 meizu.<sub>.<action>.<id> 或 meizu.<kind>.<side>；
// 注册前统一用 onGestureReal 分发。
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
  var yBelow = win.frame[1] + win.frame[3] + 10;
  var y = yBelow + mh <= h - 60 ? yBelow : Math.max(60, win.frame[1] - mh - 10);
  var overlay = uiView(sc, null, 0);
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
  menuState = { win: win, overlay: overlay, card: card, cardRect: [x, y, mw, mh], buttons: buttons };
}

// ---------------- 开关 / 设置 ----------------
function applyActive() {
  var want = switchOn && !!P("enabled", true);
  if (!want) { if (active) disableAll(); return; }
  var was = active;
  active = true;
  if (ensureHost()) {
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
  if (outsideView) safe("outsideHide", function () { outsideView.setHidden_(true); });
  refreshCornerVisibility();
  log("[魅族小窗] 已停用");
}
function tick() {
  if (!active) return;
  if (!holder) {
    if (ensureHost()) {
      updateOutside();
      orderOverlays();
    }
  }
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
});
after(1.0, function () { applyActive(); });
tickTimer = every(1.0, tick);
