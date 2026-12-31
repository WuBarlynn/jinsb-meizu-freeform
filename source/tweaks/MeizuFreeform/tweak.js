// 魅族小窗全手势 (Meizu Freeform) for jinsb
// Flyme 3.0 风格自由小窗：边角扇形呼出 + 普通窗/迷你窗/全屏/贴边挂起全套手势。
// 原生小窗托管复用 jinsb 内置的 MilkyWay（默认开启），本脚本负责 Flyme 手势、窗口形态与界面。
// 兼容 jinsb 1.0.11（SorenNing PullOverX 版）及更新的上游 jinsb。
// 仅使用 jinsb 旧版脚本 API：cls / hook / views / after / every / pref / onPrefs / onSwitch / whenGone / log。

var TAG_CORNER_L = 101;
var TAG_CORNER_R = 102;
var TAG_BOTTOM_L = 103;
var TAG_BOTTOM_R = 104;
var TAG_OUTSIDE = 202;
var TAG_MORE = 700;
var TAG_MENU = 701;
var TAG_IND_BASE = 1000;      // + win.id：普通/全屏窗底部指示条
var TAG_MINI_BASE = 2000;     // + win.id：迷你窗整窗触控层
var TAG_EAR_BASE = 3000;      // + win.id：贴边耳朵
var nextWinId = 1;

var active = false;
var switchOn = true;
var host = null;
var holder = null;
var outsideView = null;

var windows = [];
var hitViews = [];          // {view, kind: 'corner'|'bottom', side, tag}
var cornerHits = [];
var bottomHits = [];

var fanState = null;        // {overlay, side, items, cells, selected, t0, stop, label}
var moreState = null;       // {overlay, card, apps, page, cells, closeRect, prevRect, nextRect, cardRect}
var menuState = null;       // {win, overlay, card, cardRect, buttons}

var gesture = null;
var iconCache = {};
var errLogged = {};
var appIconCacheLoaded = false;
var allAppsCache = null;
var pendingOpens = {};
var hostLogged = false;
var feedbackGenerator = null;
var tickTimer = null;

// ---------------- 基础工具 ----------------
// 用 UIImageView 做所有可交互的透明捕获视图：只 hook UIImageView 的触摸方法，
// 不再全局 hook UIApplication sendEvent:（之前会拖慢整个 SpringBoard 的滑动）。
function makeCatcher(frame, tag) {
  var V = C("UIImageView");
  if (!V) return null;
  var v = safe("catcher", function () { return V.alloc().initWithFrame_(frame); }, null);
  if (!v) return null;
  safe("catcherUI", function () {
    v.setBackgroundColor_(clearColor());
    v.setUserInteractionEnabled_(true);
    v.setTag_(tag);
    v.setContentMode_(1);
  });
  return v;
}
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
function setFrameSafe(v, f) {
  if (!v) return;
  safe("setFrame", function () { v.setFrame_(f); });
}
function removeView(v) {
  if (!v) return;
  safe("removeView", function () { v.removeFromSuperview(); });
}
function bringFront(v) {
  if (!v || !holder) return;
  safe("bringFront", function () { holder.bringSubviewToFront_(v); });
}
function toArray(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  try {
    if (typeof x.count === "function") {
      var n = Number(x.count());
      var a = [];
      for (var i = 0; i < n; i++) {
        try { a.push(x.objectAtIndex_(i)); } catch (e) {}
      }
      return a;
    }
  } catch (e) {}
  try {
    var all = x.allObjects();
    if (Array.isArray(all)) return all;
  } catch (e) {}
  return [];
}

// ---------------- 应用信息与图标 ----------------
function appObject(bundle) {
  return safe("appObject", function () {
    var ctrl = C("SBApplicationController");
    if (!ctrl) return null;
    return ctrl.sharedInstance().applicationWithBundleIdentifier_(bundle);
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
    if (UI) img = UI.call("_applicationIconImageForBundleIdentifier:format:", bundle, 2);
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
function makeAppTile(bundle, size, bg) {
  return makeIconView(bundle, size, false, null);
}
function makeRoundIcon(bundle, size) {
  return makeIconView(bundle, size, true, null);
}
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
    t.setTag_(999);
    var l = uiLabel([10, 0, tw - 20, th], String(text), 14, white(0.96), 1);
    if (l) t.addSubview_(l);
    holder.addSubview_(t);
    holder.bringSubviewToFront_(t);
    after(1.5, function () { removeView(t); });
  });
}

// ---------------- 预先准备：边角 / 底部触发区域 ----------------
function createHit(frame, tag, kind, side) {
  var v = makeCatcher(frame, tag);
  if (!v) return null;
  if (!holder) return null;
  holder.addSubview_(v);
  var rec = { view: v, tag: tag, kind: kind, side: side, rect: frame };
  hitViews.push(rec);
  if (kind === "corner") cornerHits.push(rec);
  else bottomHits.push(rec);
  return rec;
}
function buildCornerHits() {
  if (!holder || cornerHits.length) return;
  var sc = screenRect(), w = sc[2], h = sc[3];
  var R = 56, rad = 42, sideLen = 22;
  var angles = [104, 120, 136, 152, 166];
  for (var i = 0; i < angles.length; i++) {
    var a = angles[i] * Math.PI / 180;
    var px = R + rad * Math.cos(a);
    var py = h - R + rad * Math.sin(a);
    var fl = [clamp(px - sideLen / 2, 0, w - sideLen), clamp(py - sideLen / 2, 0, h - sideLen), sideLen, sideLen];
    var fr = [w - fl[0] - sideLen, fl[1], sideLen, sideLen];
    createHit(fl, TAG_CORNER_L, "corner", "left");
    createHit(fr, TAG_CORNER_R, "corner", "right");
  }
}
function updateBottomHits() {
  if (!holder) return;
  var want = active && !!P("bottomSwipe", false);
  if (want && !bottomHits.length) {
    var sc = screenRect(), w = sc[2], h = sc[3];
    var bw = Math.round(w * 0.30);
    createHit([0, h - 20, bw, 20], TAG_BOTTOM_L, "bottom", "left");
    createHit([w - bw, h - 20, bw, 20], TAG_BOTTOM_R, "bottom", "right");
  } else if (!want && bottomHits.length) {
    for (var i = 0; i < bottomHits.length; i++) {
      removeView(bottomHits[i].view);
      var idx = hitViews.indexOf(bottomHits[i]);
      if (idx >= 0) hitViews.splice(idx, 1);
    }
    bottomHits = [];
  }
}
function refreshHitsVisibility() {
  var left = active && !!P("cornerLeft", true);
  var right = active && !!P("cornerRight", true);
  for (var i = 0; i < cornerHits.length; i++) {
    var h = cornerHits[i];
    var on = h.side === "left" ? left : right;
    safe("hitVis", function () { h.view.setHidden_(!on); });
  }
  var bottomOn = active && !!P("bottomSwipe", false);
  for (var j = 0; j < bottomHits.length; j++) {
    safe("hitVis", function () { bottomHits[j].view.setHidden_(!bottomOn); });
  }
}
function orderOverlays() {
  if (!holder) return;
  safe("orderBack", function () { if (outsideView) holder.sendSubviewToBack_(outsideView); });
  for (var i = 0; i < windows.length; i++) {
    var w = windows[i];
    if (w.earView && w.mode === "docked") safe("orderEar", function () { holder.bringSubviewToFront_(w.earView); });
  }
  for (var j = 0; j < hitViews.length; j++) {
    safe("orderHit", function () { holder.bringSubviewToFront_(hitViews[j].view); });
  }
  if (fanState && fanState.overlay) safe("orderFan", function () { holder.bringSubviewToFront_(fanState.overlay); });
  if (moreState && moreState.overlay) safe("orderMore", function () { holder.bringSubviewToFront_(moreState.overlay); });
  if (menuState && menuState.overlay) safe("orderMenu", function () { holder.bringSubviewToFront_(menuState.overlay); });
}

// ---------------- 宿主（MilkyWay 原生托管窗口） ----------------
function ensureHost() {
  if (!active || !switchOn) return false;
  if (holder) return true;
  var W = C("MWPassthroughWindow");
  if (!W) {
    if (!hostLogged) { hostLogged = true; log("[魅族小窗] 当前 jinsb 没有内置 MilkyWay，无法托管原生小窗"); }
    return false;
  }
  var h = safe("mwShared", function () { return W.sharedInstance(); }, null);
  if (!h) {
    // MilkyWay 的构造器还没跑（或开关被关）：自己建它的 passthrough window
    h = safe("mwCreate", function () {
      var n = W.alloc().init();
      if (!n) return null;
      var sc = screenRect();
      n.setFrame_(sc);
      n.setBackgroundColor_(clearColor());
      n.setClipsToBounds_(true);
      n.setWindowLevel_(1999);
      W.setSharedInstance_(n);
      n.setHidden_(false);
      return n;
    }, null);
  }
  if (!h) return false;
  host = h;
  var hd = safe("mwHolder", function () { return W.contentHolder() || h; }, h);
  if (!hd) return false;
  holder = hd;
  var sc = screenRect();
  outsideView = makeCatcher(sc, TAG_OUTSIDE);
  if (outsideView) {
    safe("outsideSetup", function () {
      outsideView.setHidden_(true);
      holder.addSubview_(outsideView);
    });
  }
  buildCornerHits();
  updateBottomHits();
  refreshHitsVisibility();
  if (!hostLogged) { hostLogged = true; log("[魅族小窗] 已接入 MilkyWay 原生小窗托管"); }
  return true;
}

// ---------------- 窗口几何 & 动画 ----------------
function aspectOf(scene) {
  var a = 0;
  safe("aspect", function () {
    var s = scene.settings();
    if (s) {
      var f = s.frame();
      if (f && Number(f[2]) > 0 && Number(f[3]) > 0) a = Number(f[3]) / Number(f[2]);
    }
  });
  if (!(a > 0.5 && a < 4)) {
    var sc = screenRect();
    a = sc[3] / sc[2];
  }
  if (a < 1.25) a = 1.25;
  if (a > 2.35) a = 2.35;
  return a;
}
function bubbleWidth() {
  var sc = screenRect();
  var k = String(P("bubbleSize", "中"));
  var base = k === "小" ? 112 : (k === "大" ? 172 : 142);
  return Math.round(base * sc[2] / 393);
}
function computeFrames(win) {
  var sc = screenRect(), w = sc[2], h = sc[3];
  var aspect = win.aspect || h / w;
  var nw = Math.round(w * 0.82);
  var nh = Math.round(nw * aspect);
  if (nh > h * 0.78) nh = Math.round(h * 0.78);
  var nx = Math.round((w - nw) / 2);
  var ny = Math.round(h * 0.47 - nh / 2);
  var mw;
  if (win.sizeKey) {
    var base = win.sizeKey === "小" ? 112 : (win.sizeKey === "大" ? 172 : 142);
    mw = Math.round(base * w / 393);
  } else {
    mw = bubbleWidth();
  }
  var mh = Math.round(mw * aspect);
  if (mh > h * 0.42) mh = Math.round(h * 0.42);
  if (!win.miniPos) win.miniPos = [w - mw - 16, Math.round(h * 0.60)];
  var mx = clamp(win.miniPos[0], -mw + 30, w - 30);
  var my = clamp(win.miniPos[1], 40, h - mh - 60);
  win.miniPos = [mx, my];
  return {
    normal: [nx, ny, nw, nh],
    mini: [mx, my, mw, mh],
    full: [0, 0, w, h]
  };
}
function applyFrame(win, f, mode, final) {
  if (!win) return;
  win.frame = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
  if (win.mode !== "docked") {
    safe("winFrame", function () { win.wv.setFrame_(win.frame); });
  }
  if (win.indicator) {
    var indHide = (mode === "mini");
    if (win.indHidden !== indHide) {
      win.indHidden = indHide;
      safe("indVis", function () { win.indicator.setHidden_(indHide); });
    }
  }
  if (win.miniOverlay) {
    var miniHide = (mode !== "mini");
    if (win.miniHidden !== miniHide) {
      win.miniHidden = miniHide;
      safe("miniVis", function () { win.miniOverlay.setHidden_(miniHide); });
    }
  }
  var radius = mode === "mini" ? 20 : (mode === "full" ? 0 : 26);
  if (win.appliedRadius !== radius) {
    win.appliedRadius = radius;
    safe("winRadius", function () { win.wv.layer().setCornerRadius_(radius); });
  }
  if (final) {
    if (win.indicator) {
      safe("indFrame", function () {
        win.indicator.setFrame_([(win.frame[2] - 120) / 2, win.frame[3] - 30, 120, 30]);
      });
    }
    if (win.miniOverlay) {
      safe("miniFrame", function () { win.miniOverlay.setFrame_([0, 0, win.frame[2], win.frame[3]]); });
    }
    safe("winLayout", function () { win.wv.layoutIfNeeded(); });
  }
}
function stopAnim(win) {
  if (!win) return;
  if (win.animStop) {
    try { win.animStop(); } catch (e) {}
    win.animStop = null;
  }
  if (win.wv) safe("animRemove", function () { win.wv.layer().removeAnimationForKey_("meizu.win"); });
}
// 原生 Core Animation 弹簧：把窗口最终 frame 先设好，再用 layer transform 从起始矩形弹簧到最终矩形，
// 不再用 JS 定时器每帧调 SpringBoard。
function animateWin(win, to, mode, done) {
  if (!win) return;
  stopAnim(win);
  var from = win.frame.slice();
  applyFrame(win, to, mode, true);
  var fw = to[2], fh = to[3];
  if (!(fw > 0 && fh > 0)) { if (done) done(); return; }
  var sx = from[2] / fw, sy = from[3] / fh;
  var tx = (from[0] + from[2] / 2) - (to[0] + to[2] / 2);
  var ty = (from[1] + from[3] / 2) - (to[1] + to[3] / 2);
  if (Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002 && Math.abs(tx) < 0.5 && Math.abs(ty) < 0.5) {
    if (done) done();
    return;
  }
  safe("winAnim", function () {
    var NSValue = C("NSValue"), CASpring = C("CASpringAnimation");
    if (!NSValue || !CASpring) return;
    var fromVal = NSValue.valueWithCGAffineTransform_([sx, 0, 0, sy, tx, ty]);
    var toVal = NSValue.valueWithCGAffineTransform_([1, 0, 0, 1, 0, 0]);
    var anim = CASpring.animationWithKeyPath_("transform");
    anim.setDamping_(27);
    anim.setStiffness_(250);
    anim.setMass_(1);
    anim.setInitialVelocity_(0);
    anim.setDuration_(0.5);
    anim.setFromValue_(fromVal);
    anim.setToValue_(toVal);
    win.wv.layer().addAnimation_forKey_(anim, "meizu.win");
  });
  if (done) done();
}

// ---------------- 贴边耳朵 ----------------
function ensureEar(win) {
  if (win.earView) return;
  var ear = makeCatcher([0, 0, 32, 64], TAG_EAR_BASE + win.id);
  if (!ear) return;
  safe("earSetup", function () {
    ear.setBackgroundColor_(rgb(0.12, 0.12, 0.15, 0.90));
    ear.layer().setCornerRadius_(16);
    ear.layer().setMasksToBounds_(true);
    ear.layer().setBorderWidth_(0.8);
    ear.layer().setBorderColor_(white(0.25).CGColor());
  });
  var iv = safe("earIV", function () {
    var v = C("UIImageView").alloc().initWithFrame_([3, 6, 26, 26]);
    v.setContentMode_(1);
    v.setUserInteractionEnabled_(false);
    return v;
  });
  if (iv) ear.addSubview_(iv);
  var arrow = uiLabel([0, 34, 32, 22], "‹", 18, white(0.9), 1);
  if (arrow) ear.addSubview_(arrow);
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

// ---------------- 外部点击遮罩 / 模式切换 ----------------
function updateOutside() {
  if (!outsideView) return;
  var anyOpen = false;
  for (var i = 0; i < windows.length; i++) if (windows[i].mode !== "docked") anyOpen = true;
  var pref = String(P("outsideTap", "双击关闭"));
  var show = active && anyOpen && pref !== "不关闭";
  safe("outsideVis", function () { outsideView.setHidden_(!show); });
  if (show) orderOverlays();
}
function updateWindowFrameForMode(win, mode) {
  var fr = computeFrames(win);
  return fr[mode] || fr.normal;
}
function setMode(win, mode, animate, done) {
  if (!win || windows.indexOf(win) < 0) return;
  if (!holder) return;
  var oldMode = win.mode;
  if (oldMode === mode) {
    var f0 = updateWindowFrameForMode(win, mode);
    if (animate) animateWin(win, f0, mode, done);
    else { applyFrame(win, f0, mode, true); if (done) done(); }
    return;
  }
  if (oldMode === "mini") win.miniPos = [win.frame[0], win.frame[1]];

  if (mode === "docked") {
    stopAnim(win);
    var ssc = screenRect();
    var dmw = win.frame[2], dmh = win.frame[3];
    win.dockSide = win.dockSide || (win.frame[0] + win.frame[2] / 2 < ssc[2] / 2 ? "left" : "right");
    var dfy = clamp(win.frame[1], 70, ssc[3] - dmh - 70);
    win.miniPos = [win.dockSide === "left" ? 10 : ssc[2] - dmw - 10, dfy];
    win.frame = [win.miniPos[0], dfy, dmw, dmh];
    win.mode = "docked";
    safe("dockHide", function () { win.wv.setHidden_(true); });
    showEar(win);
    updateOutside();
    orderOverlays();
    return;
  }
  if (oldMode === "docked") {
    if (win.earView) safe("earHide", function () { win.earView.setHidden_(true); });
    safe("wvShow", function () { win.wv.setHidden_(false); win.wv.setAlpha_(1); });
  }
  win.mode = mode;
  var target = updateWindowFrameForMode(win, mode);
  if (win.earView) safe("earHide2", function () { win.earView.setHidden_(true); });
  safe("wvShow2", function () { win.wv.setHidden_(false); win.wv.setAlpha_(1); });
  bringFront(win.wv);
  updateOutside();
  orderOverlays();
  if (animate) {
    animateWin(win, target, mode, function () {
      updateOutside();
      if (done) done();
    });
  } else {
    stopAnim(win);
    applyFrame(win, target, mode, true);
    if (done) done();
  }
}
function bringWindowToFront(win) {
  if (!win || windows.indexOf(win) < 0) return;
  windows = windows.filter(function (x) { return x !== win; });
  windows.push(win);
  if (win.mode !== "docked") bringFront(win.wv);
  orderOverlays();
}

// ---------------- 窗口创建 / 关闭 ----------------
function stripWindowChrome(wv) {
  safe("hideTitle", function () {
    var tb = wv.titleBar();
    if (tb) tb.setHidden_(true);
  });
  safe("zeroTop", function () {
    var cons = wv.constraints();
    for (var i = 0; i < cons.length; i++) {
      try {
        var c = cons[i];
        var fa = Number(c.firstAttribute());
        var sa = Number(c.secondAttribute());
        if (fa === 3 && sa === 3) c.setConstant_(0);
      } catch (e) {}
    }
  });
}
function createWin(bundle, scene, initialMode, origin) {
  try {
    if (!holder) return;
    var content = cls("MWSceneHelper").createLayerHostView_(bundle);
    if (!content) { log("[魅族小窗] 无法创建托管视图: " + bundle); return; }
    var W = C("MWWindowView");
    if (!W) { log("[魅族小窗] 缺少 MWWindowView"); return; }
    var wv = W.alloc().initWithContentView_identifier_scene_(content, bundle, scene);
    if (!wv) { log("[魅族小窗] 创建小窗失败: " + bundle); return; }
    var PH = C("MWPassthroughWindow");
    safe("layoutHolder", function () { PH.layoutContentHolder(); });
    var targetView = safe("targetHolder", function () { return PH.contentHolder() || host; }, holder);
    targetView.addSubview_(wv);
    safe("addWindowedId", function () { PH.addWindowedId_(bundle); });
    safe("keepAlive", function () { C("MWSceneHelper").startKeepAliveForBundleID_(bundle); });
    safe("bgScene", function () { C("MWBackgrounderManager").sharedInstance().setForegroundSceneID_enabled_(bundle, true); });
    safe("bgApp", function () { C("MWBackgrounderManager").sharedInstance().setForeground_enabled_(bundle, true); });
    safe("wake", function () { C("MWSceneHelper").wakeUpScene_(bundle); });
    safe("fg", function () { C("MWSceneHelper").setSceneForeground_foreground_(scene, true); });

    stripWindowChrome(wv);
    var winId = nextWinId++;
    var win = {
      id: winId,
      bundle: bundle,
      scene: scene,
      wv: wv,
      content: content,
      indicator: null,
      miniOverlay: null,
      mode: initialMode || "normal",
      frame: [0, 0, 0, 0],
      aspect: aspectOf(scene),
      miniPos: null,
      sizeKey: null,
      earView: null,
      earIcon: null,
      earArrow: null,
      earRect: null,
      dockSide: null,
      lastTapAt: 0,
      animStop: null,
      appliedRadius: null
    };
    // 底部指示条：120x30 的可触摸透明区域，里面是 76x5 的小胶囊
    var ind = makeCatcher([0, 0, 120, 30], TAG_IND_BASE + winId);
    if (ind) {
      safe("indSetup", function () {
        ind.setAutoresizingMask_(13); // left | right | top 可伸缩 → 始终贴底居中
        var pill = uiView([22, 25, 76, 5], white(0.90), 2.5);
        if (pill) {
          pill.setUserInteractionEnabled_(false);
          ind.addSubview_(pill);
        }
      });
      wv.addSubview_(ind);
      win.indicator = ind;
    }
    // 迷你窗整窗触控层：盖住托管画面，接管拖动 / 单击 / 双击 / 长按
    var ov = makeCatcher([0, 0, 1, 1], TAG_MINI_BASE + winId);
    if (ov) {
      safe("miniSetup", function () {
        ov.setAutoresizingMask_(63); // 全方向自适应填满窗口
        ov.setHidden_(true);
      });
      wv.addSubview_(ov);
      win.miniOverlay = ov;
    }
    var frameSet = computeFrames(win);
    var finalFrame = frameSet[win.mode] || frameSet.normal;
    windows.push(win);

    // 起始帧：扇形/列表从图标位置弹出；迷你窗从全屏收拢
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
    applyFrame(win, startFrame, win.mode, true);
    updateOutside();
    orderOverlays();
    animateWin(win, finalFrame, win.mode, function () {
      applyFrame(win, finalFrame, win.mode, true);
      updateOutside();
    });
    log("[魅族小窗] 打开 " + appDisplayName(bundle) + " (" + win.mode + ")");
  } catch (e) {
    noteErr("createWin", e);
  }
}
function closeWin(win) {
  if (!win || windows.indexOf(win) < 0) return;
  stopAnim(win);
  safe("closeNative", function () { win.wv.closeButtonAction_(null); });
  safe("closeRemove", function () { win.wv.removeFromSuperview(); });
  safe("closeKeepAlive", function () { C("MWSceneHelper").stopKeepAliveForBundleID_(win.bundle); });
  safe("closeBg1", function () { C("MWBackgrounderManager").sharedInstance().setForegroundSceneID_enabled_(win.bundle, false); });
  safe("closeBg2", function () { C("MWBackgrounderManager").sharedInstance().setForeground_enabled_(win.bundle, false); });
  safe("closeWinId", function () { C("MWPassthroughWindow").removeWindowedId_(win.bundle); });
  if (win.earView) removeView(win.earView);
  windows = windows.filter(function (x) { return x !== win; });
  if (gesture && gesture.win === win) gesture = null;
  if (menuState && menuState.win === win) hideMenu();
  updateOutside();
  orderOverlays();
  log("[魅族小窗] 已关闭 " + appDisplayName(win.bundle));
}
function closeAllWins() {
  var copy = windows.slice();
  for (var i = 0; i < copy.length; i++) closeWin(copy[i]);
}

// ---------------- 打开应用（轮询等待 FBScene） ----------------
function getScene(bundle) {
  return safe("getScene", function () {
    var s = C("MWSceneHelper");
    if (!s) return null;
    var scene = s.getFBScene_(bundle);
    return scene || null;
  }, null);
}
function openAppInWindow(bundle, mode, origin) {
  if (!active || !holder || !bundle) return;
  bundle = String(bundle);
  if (bundle === "com.apple.springboard") return;
  // 已有该应用窗口：置顶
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

  var scene = getScene(bundle);
  if (scene) { createWin(bundle, scene, mode || "normal", origin); return; }

  pendingOpens[bundle] = true;
  var launched = false;
  try {
    C("UIApplication").sharedApplication().launchApplicationWithIdentifier_suspended_(bundle, true);
    launched = true;
  } catch (e) { noteErr("launchApp", e); }
  var tries = 0;
  function poll() {
    if (!active) { delete pendingOpens[bundle]; return; }
    tries++;
    var scn = getScene(bundle);
    if (scn) {
      delete pendingOpens[bundle];
      createWin(bundle, scn, mode || "normal", origin);
      return;
    }
    if (tries < 22) { after(0.3, poll); return; }
    delete pendingOpens[bundle];
    log("[魅族小窗] 打开失败（未找到场景）: " + bundle);
    toast("无法打开 " + appDisplayName(bundle));
  }
  if (!launched) { delete pendingOpens[bundle]; toast("无法启动应用"); return; }
  after(0.35, poll);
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
  if (b) return b;
  b = safe("front2", function () {
    var H = C("POApplicationHelper");
    if (!H) return null;
    var v = H.frontMostBundleId();
    return v ? String(v) : null;
  }, null);
  return b;
}

// ---------------- 应用列表（“更多”面板） ----------------
function getAllApps() {
  if (allAppsCache) return allAppsCache;
  var res = [], seen = {};
  // LSApplicationWorkspace 的 Type=User 列表：只含用户安装的 App（实测 218 个，排除隐藏系统服务）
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
    // 兜底：SBApplicationController，剔除隐藏/内部/未安装项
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
  safe("listLog", function () { log("[魅族小窗] 应用列表 " + res.length + " 个" + (res.length ? "，首个 " + res[0].id : "")); });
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
    var tile = makeAppTile(app.id, sz, null);
    if (tile) {
      setFrameSafe(tile, [(cellW - sz) / 2, 6, sz, sz]);
      cell.addSubview_(tile);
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
  var overlay = makeCatcher(sc, TAG_MORE);
  if (!overlay) return;
  safe("moreOverlayUI", function () { overlay.setBackgroundColor_(black(0.42)); });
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
  overlay.setTag_(997);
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
    safe("fanTileUI", function () {
      tile.setUserInteractionEnabled_(false);
      // 原生淡入，不做 JS 逐帧动画
      var anim = C("CABasicAnimation").animationWithKeyPath_("opacity");
      anim.setFromValue_(0);
      anim.setToValue_(1);
      anim.setDuration_(0.18);
      tile.layer().addAnimation_forKey_(anim, "fanFade");
    });
    setFrameSafe(tile, [cxp - sz / 2, cyp - sz / 2, sz, sz]);
    safe("fanAdd", function () { overlay.addSubview_(tile); });
    cells.push({
      view: tile, item: items[i], center: [cxp, cyp],
      rect: [cxp - sz / 2, cyp - sz / 2, sz, sz], selected: false
    });
  }
  holder.addSubview_(overlay);
  bringFront(overlay);
  orderOverlays();
  fanState = {
    overlay: overlay, side: side, items: items, cells: cells, selected: -1,
    pivot: [pivotX, pivotY], label: label
  };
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
  // 只改旧高亮和新高亮两个图标，减少跨进程调用
  if (prevIdx >= 0 && st.cells[prevIdx] && st.cells[prevIdx].view) {
    safe("fanUnsel", function () { st.cells[prevIdx].view.setTransform_([1, 0, 0, 1, 0, 0]); });
  }
  if (idx >= 0 && st.cells[idx] && st.cells[idx].view) {
    safe("fanSel", function () { st.cells[idx].view.setTransform_([1.16, 0, 0, 1.16, 0, 0]); });
  }
  for (var i = 0; i < st.cells.length; i++) st.cells[i].selected = i === idx;
  if (st.label) {
    var txt = "";
    if (idx >= 0 && st.cells[idx]) txt = st.cells[idx].item.more ? "更多应用" : st.cells[idx].item.name;
    safe("fanLabel", function () { st.label.setText_(txt); st.label.setAlpha_(idx >= 0 ? 1 : 0); });
  }
  if (idx >= 0) vibrate(0);
}

// ---------------- 迷你窗长按菜单（尺寸 / 关闭） ----------------
function hideMenu() {
  if (!menuState) return;
  removeView(menuState.overlay);
  menuState = null;
}
function showMiniMenu(win) {
  if (!holder || !win) return;
  hideMenu();
  var sc = screenRect(), w = sc[2], h = sc[3];
  var mw = Math.min(244, w - 24), mh = 126;
  var x = clamp(Math.round(win.frame[0] + win.frame[2] / 2 - mw / 2), 10, w - mw - 10);
  var yBelow = win.frame[1] + win.frame[3] + 10;
  var y = yBelow + mh <= h - 60 ? yBelow : Math.max(60, win.frame[1] - mh - 10);
  var overlay = makeCatcher(sc, TAG_MENU);
  if (!overlay) return;
  var card = uiView([x, y, mw, mh], rgb(0.11, 0.11, 0.14, 0.97), 24);
  if (!card) { removeView(overlay); return; }
  safe("menuCard", function () { card.setUserInteractionEnabled_(false); });
  overlay.addSubview_(card);
  var title = uiLabel([16, 10, mw - 32, 22], appDisplayName(win.bundle), 15, white(0.96), 0);
  if (title) card.addSubview_(title);
  var buttons = [];
  var cur = win.sizeKey || String(P("bubbleSize", "中"));
  var labels = ["小", "中", "大"];
  for (var i = 0; i < labels.length; i++) {
    var lbl = labels[i];
    var bx = 16 + i * 72, by = 39, bw = 64, bh = 34;
    var selected = cur === lbl;
    var btn = uiView([bx, by, bw, bh], selected ? rgb(0.22, 0.52, 1.0, 0.95) : white(0.13), 13);
    if (btn) {
      btn.setUserInteractionEnabled_(false);
      btn.addSubview_(uiLabel([0, 0, bw, bh], lbl, 14, white(0.96), 1));
      card.addSubview_(btn);
    }
    buttons.push({ rect: [x + bx, y + by, bw, bh], action: "size", value: lbl });
  }
  var cb = uiView([16, 82, mw - 32, 32], rgb(1.0, 0.25, 0.25, 0.16), 13);
  if (cb) {
    cb.setUserInteractionEnabled_(false);
    cb.addSubview_(uiLabel([0, 0, mw - 32, 32], "关闭小窗", 14, rgb(1.0, 0.45, 0.45, 1), 1));
    card.addSubview_(cb);
  }
  buttons.push({ rect: [x + 16, y + 82, mw - 32, 32], action: "close" });
  holder.addSubview_(overlay);
  bringFront(overlay);
  menuState = { win: win, overlay: overlay, card: card, cardRect: [x, y, mw, mh], buttons: buttons };
  orderOverlays();
}

// ---------------- 触摸状态机 ----------------
function pointOf(t) {
  try {
    var p = t.locationInView_(holder);
    if (p && p.length >= 2) return [Number(p[0]), Number(p[1])];
  } catch (e) {}
  return null;
}
function pointInCatcher(tag, t, view) {
  if (tag === TAG_MORE || tag === TAG_MENU) {
    try {
      var q = t.locationInView_(view);
      if (q && q.length >= 2) return [Number(q[0]), Number(q[1])];
    } catch (e) {}
  }
  return pointOf(t);
}
function firstTouch(touches) {
  if (!touches) return null;
  try {
    var t = touches.anyObject();
    if (t) return t;
  } catch (e) {}
  try {
    var a = toArray(touches);
    if (a && a.length) return a[0];
  } catch (e) {}
  return null;
}
function findWinById(id) {
  for (var i = 0; i < windows.length; i++) if (windows[i].id === id) return windows[i];
  return null;
}
function beginTouchAt(tag, x, y) {
  // 1. 迷你窗长按菜单 / 应用列表优先（模态）
  if (menuState) {
    gesture = { type: "menu", viewTag: tag, start: [x, y], last: [x, y], moved: false };
    return true;
  }
  if (moreState) {
    gesture = { type: "panel", viewTag: tag, start: [x, y], last: [x, y], moved: false };
    return true;
  }
  // 2. 边角 / 底部触发区
  var isCornerTag = tag === TAG_CORNER_L || tag === TAG_CORNER_R;
  var isBottomTag = tag === TAG_BOTTOM_L || tag === TAG_BOTTOM_R;
  if (isCornerTag || isBottomTag) {
    var side = (tag === TAG_CORNER_R || tag === TAG_BOTTOM_R) ? "right" : "left";
    if (isCornerTag) {
      var cornerOn = side === "left" ? !!P("cornerLeft", true) : !!P("cornerRight", true);
      if (!cornerOn) return false;
    }
    gesture = {
      type: "corner", viewTag: tag, start: [x, y], last: [x, y],
      side: side, fromBottom: isBottomTag,
      canFan: !isBottomTag && (side === "left" ? !!P("cornerLeft", true) : !!P("cornerRight", true)),
      canBottom: !!P("bottomSwipe", false),
      moved: false, mode: "none", fanShown: false, reachedTop: false,
      selected: -1, startTime: Date.now()
    };
    return true;
  }
  // 3. 贴边耳朵
  if (tag >= TAG_EAR_BASE && tag < TAG_EAR_BASE + 1000) {
    var ew = findWinById(tag - TAG_EAR_BASE);
    if (!ew) return false;
    gesture = { type: "ear", viewTag: tag, win: ew, start: [x, y], last: [x, y], moved: false, startTime: Date.now() };
    return true;
  }
  // 4. 底部指示条（普通窗 / 全屏窗）
  if (tag >= TAG_IND_BASE && tag < TAG_IND_BASE + 1000) {
    var iw = findWinById(tag - TAG_IND_BASE);
    if (!iw) return false;
    bringWindowToFront(iw);
    gesture = {
      type: "indicator", viewTag: tag, win: iw, start: [x, y], last: [x, y],
      startFrame: iw.frame.slice(), startTime: Date.now(), moved: false,
      dir: null, previewMode: null
    };
    return true;
  }
  // 5. 迷你窗整窗触控层
  if (tag >= TAG_MINI_BASE && tag < TAG_MINI_BASE + 1000) {
    var mw = findWinById(tag - TAG_MINI_BASE);
    if (!mw) return false;
    bringWindowToFront(mw);
    gesture = {
      type: "mini", viewTag: tag, win: mw, start: [x, y], last: [x, y],
      startFrame: mw.frame.slice(), startTime: Date.now(), moved: false,
      longPressed: false, outSide: null
    };
    var g = gesture;
    after(0.48, function () {
      if (gesture === g && gesture.type === "mini" && !g.moved && !g.longPressed) {
        g.longPressed = true;
        vibrate(2);
        showMiniMenu(g.win);
      }
    });
    return true;
  }
  // 6. 窗外点击
  if (tag === TAG_OUTSIDE) {
    if (windows.length && String(P("outsideTap", "双击关闭")) !== "不关闭") {
      gesture = { type: "outside", viewTag: tag, start: [x, y], last: [x, y], moved: false, startTime: Date.now() };
      return true;
    }
    return false;
  }
  return false;
}
function finishOutside() {
  var pref = String(P("outsideTap", "双击关闭"));
  if (!windows.length) return;
  var top = windows[windows.length - 1];
  if (pref === "单击关闭") {
    closeWin(top);
    return;
  }
  var now = Date.now();
  if (outsideLastTap && now - outsideLastTap < 360) {
    outsideLastTap = 0;
    closeWin(top);
  } else {
    outsideLastTap = now;
  }
}
var outsideLastTap = 0;

function setViewAlpha(win, a) {
  if (!win) return;
  safe("alpha", function () { win.wv.setAlpha_(a); });
}
function moveIndicator(g, x, y, phase) {
  var dx = x - g.start[0], dy = y - g.start[1];
  if (Math.abs(dy) > 3) g.moved = true;
  var win = g.win;
  if (!win || windows.indexOf(win) < 0) return;
  if (phase === 3 || phase === 4 || phase === 5) {
    var sc = screenRect();
    if (phase === 4) {
      setViewAlpha(win, 1);
      animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null);
      return;
    }
    if (g.previewMode === "mini") {
      if (-dy > 30) { setMode(win, "mini", true); vibrate(1); }
      else { setViewAlpha(win, 1); animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null); }
    } else if (g.previewMode === "full") {
      if (dy > 34) { setMode(win, "full", true); vibrate(1); }
      else { setViewAlpha(win, 1); animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null); }
    } else if (g.previewMode === "close") {
      if (dy > 90) { closeWin(win); }
      else { setViewAlpha(win, 1); animateWin(win, updateWindowFrameForMode(win, win.mode), win.mode, null); }
    } else {
      setViewAlpha(win, 1);
    }
    return;
  }
  // 移动
  if (Math.abs(dy) <= 4) return;
  var dir = dy < 0 ? "up" : "down";
  g.dir = dir;
  var fr = computeFrames(win);
  if (dir === "up") {
    g.previewMode = "mini";
    var total = Math.max(90, g.startFrame[3] * 0.35);
    var prog = clamp(-dy / total, 0, 1);
    var e = 1 - Math.pow(1 - prog, 2);
    var f = lerpRect(g.startFrame, fr.mini, e);
    applyFrame(win, f, "normal", false);
  } else {
    var action = String(P("downSwipeAction", "全屏"));
    if (action === "关闭小窗") {
      g.previewMode = "close";
      var f2 = [g.startFrame[0], g.startFrame[1] + dy, g.startFrame[2], g.startFrame[3]];
      applyFrame(win, f2, "normal", false);
      setViewAlpha(win, Math.max(0.25, 1 - dy / 380));
    } else {
      g.previewMode = "full";
      var total2 = Math.max(150, screenRect()[3] * 0.34);
      var prog2 = clamp(dy / total2, 0, 1);
      var e2 = 1 - Math.pow(1 - prog2, 2);
      var f3 = lerpRect(g.startFrame, fr.full, e2);
      applyFrame(win, f3, "normal", false);
    }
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
function moveMini(g, x, y, phase) {
  var win = g.win;
  if (!win || windows.indexOf(win) < 0) return;
  var dx = x - g.start[0], dy = y - g.start[1];
  if (!g.moved && Math.sqrt(dx * dx + dy * dy) > 14) { g.moved = true; win.lastTapAt = 0; }
  if (phase === 3 || phase === 4 || phase === 5) {
    if (g.longPressed) { if (menuState && menuState.win === win) { /* 菜单保持打开 */ } return; }
    if (!g.moved) {
      if (phase !== 3) return;
      var now = Date.now();
      if (win.lastTapAt && now - win.lastTapAt < 340) {
        win.lastTapAt = 0;
        vibrate(1);
        setMode(win, "full", true);
      } else {
        win.lastTapAt = now;
        var tw = win, at = now;
        after(0.30, function () {
          if (!active) return;
          if (tw.lastTapAt === at && windows.indexOf(tw) >= 0) {
            tw.lastTapAt = 0;
            if (tw.mode === "mini") setMode(tw, "normal", true);
          }
        });
      }
      return;
    }
    if (phase === 4) {
      win.miniPos = [g.startFrame[0], g.startFrame[1]];
      animateWin(win, g.startFrame, "mini", function () { win.miniPos = [g.startFrame[0], g.startFrame[1]]; });
      return;
    }
    var sc = screenRect(), w = sc[2], h = sc[3];
    var cx = win.frame[0] + win.frame[2] / 2;
    var outSide = g.outSide;
    if (outSide === "left" || outSide === "right" || x <= 2 || x >= w - 2 || cx < 0 || cx > w) {
      var side = (outSide === "left" || outSide === "right") ? outSide : (x < w / 2 ? "left" : "right");
      win.dockSide = side;
      win.miniPos = [win.frame[0], win.frame[1]];
      setMode(win, "docked", false);
      vibrate(1);
      return;
    }
    var mw = win.frame[2], mh = win.frame[3];
    var nx = clamp(win.frame[0], 10, w - mw - 10);
    var ny = clamp(win.frame[1], 50, h - mh - 70);
    if (nx < 26) nx = 10;
    if (nx > w - mw - 26) nx = w - mw - 10;
    win.miniPos = [nx, ny];
    animateWin(win, [nx, ny, mw, mh], "mini", function () { win.miniPos = [nx, ny]; });
    return;
  }
  if (g.longPressed) return;
  if (g.moved) {
    var f = [g.startFrame[0] + dx, g.startFrame[1] + dy, g.startFrame[2], g.startFrame[3]];
    applyFrame(win, f, "mini", false);
    var sc2 = screenRect(), sw = sc2[2];
    g.outSide = null;
    if (x <= 2) g.outSide = "left";
    else if (x >= sw - 3) g.outSide = "right";
    else if (win.frame[0] + win.frame[2] / 2 < 0) g.outSide = "left";
    else if (win.frame[0] + win.frame[2] / 2 > sw) g.outSide = "right";
  }
}
function moveCorner(g, x, y, phase) {
  var dx = x - g.start[0], dy = y - g.start[1];
  var sc = screenRect(), w = sc[2], h = sc[3];
  if (!g.moved && Math.sqrt(dx * dx + dy * dy) > 10) g.moved = true;
  if (phase === 3 || phase === 4 || phase === 5) {
    if (phase === 3) {
      if (g.mode === "fan" && fanState) {
        var item = (g.selected >= 0 && fanState.cells[g.selected]) ? fanState.cells[g.selected].item : null;
        var center = (g.selected >= 0 && fanState.cells[g.selected]) ? fanState.cells[g.selected].center : null;
        hideFan();
        if (item) {
          vibrate(1);
          if (item.more) openMorePanel();
          else openAppInWindow(item.bundle, "normal", center);
        }
      } else if (g.mode === "bottom" && g.reachedTop) {
        var b = frontmostBundle();
        if (b && b !== "com.apple.springboard") {
          vibrate(1);
          openAppInWindow(b, "mini");
        }
      }
    } else if (g.mode === "fan") {
      hideFan();
    }
    return;
  }
  if (!g.moved) return;
  if (g.mode === "none") {
    if (g.fromBottom) {
      g.mode = "bottom";
    } else {
      var mostlyVertical = dy < -8 && Math.abs(dx) < Math.abs(dy) * 0.55;
      var nearBottom = (h - g.start[1]) < 28;
      if (g.canBottom && mostlyVertical && nearBottom) g.mode = "bottom";
      else if (g.canFan) {
        g.mode = "fan";
        showFan(g.side);
        g.fanShown = true;
      } else if (g.canBottom) {
        g.mode = "bottom";
      }
    }
  }
  if (g.mode === "fan") {
    updateFanSelection(x, y, g);
  } else if (g.mode === "bottom") {
    if (y < h * 0.24 && dy < -48) g.reachedTop = true;
  }
}
function moveEar(g, x, y, phase) {
  var win = g.win;
  if (!win) return;
  var dx = x - g.start[0], dy = y - g.start[1];
  if (Math.sqrt(dx * dx + dy * dy) > 8) g.moved = true;
  if (phase === 3 || phase === 4 || phase === 5) {
    if (phase !== 3) return;
    if (!g.moved) { setMode(win, "mini", true); return; }
    var side = win.dockSide || "right";
    var inward = side === "left" ? dx : -dx;
    if (inward > 26) { setMode(win, "mini", true); vibrate(1); }
    return;
  }
  if (g.moved) {
    var side2 = win.dockSide || "right";
    var inward2 = side2 === "left" ? dx : -dx;
    if (inward2 > 60 && win.earRect) {
      // 预览：把窗口从耳朵边推出来
      var f = [win.earRect[0] + (side2 === "left" ? inward2 - 32 : 32 - inward2), win.earRect[1] - 40, bubbleWidth(), bubbleWidth() * (win.aspect || 2)];
      // 保持简单：只做视觉预览，不改变已保存的 frame
    }
  }
}
function finishMenuTouch(g, x, y, phase) {
  if (phase !== 3 || g.moved) {
    if (phase === 3 && g.moved) hideMenu();
    return;
  }
  if (!menuState) return;
  var s = menuState;
  for (var i = 0; i < s.buttons.length; i++) {
    var b = s.buttons[i];
    if (!pointIn(b.rect, x, y)) continue;
    if (b.action === "size") {
      var win = s.win;
      hideMenu();
      if (!win || windows.indexOf(win) < 0) return;
      win.sizeKey = b.value;
      if (win.mode === "docked") setMode(win, "mini", false);
      else setMode(win, "mini", true);
      return;
    }
    if (b.action === "close") {
      var w = s.win;
      hideMenu();
      closeWin(w);
      return;
    }
  }
  if (!pointIn(s.cardRect, x, y)) hideMenu();
}
function finishPanelTouch(g, x, y, phase) {
  if (phase !== 3 || g.moved) return;
  if (!moreState) return;
  var s = moreState;
  if (s.closeRect && pointIn(s.closeRect, x, y)) {
    safe("panelLog", function () { log("[魅族小窗] 面板：关闭按钮"); });
    hideMorePanel();
    return;
  }
  if (s.prevRect && pointIn(s.prevRect, x, y)) { s.page = Math.max(0, s.page - 1); renderMorePanel(); return; }
  if (s.nextRect && pointIn(s.nextRect, x, y)) { s.page = s.page + 1; renderMorePanel(); return; }
  for (var i = 0; i < s.cells.length; i++) {
    var c = s.cells[i];
    if (pointIn(c.rect, x, y)) {
      safe("panelLog", function () { log("[魅族小窗] 面板选择 " + c.id); });
      var center = [c.rect[0] + c.rect[2] / 2, c.rect[1] + c.rect[3] / 2];
      hideMorePanel();
      openAppInWindow(c.id, "normal", center);
      return;
    }
  }
  if (!pointIn(s.cardRect, x, y)) {
    safe("panelLog", function () {
      log("[魅族小窗] 面板点外侧 " + Math.round(x) + "," + Math.round(y) + " 卡片 " + Math.round(s.cardRect[0]) + "," + Math.round(s.cardRect[1]) + "," + Math.round(s.cardRect[2]) + "," + Math.round(s.cardRect[3]));
    });
    hideMorePanel();
    return;
  }
}

// 只处理落在我们自己捕获视图上的触摸（UIImageView 子类 hook）。
// 不再 hook UIApplication sendEvent:，其它 App/桌面滑动完全不经过 JS。
function handleResponderTouch(tag, phase, touches, view) {
  if (!active) return false;
  if (phase === 0) {
    if (gesture) return true;
    if (!tag) return false;
    var t0 = firstTouch(touches);
    if (!t0) return false;
    var p0 = pointInCatcher(tag, t0, view);
    if (!p0) return false;
    return beginTouchAt(tag, p0[0], p0[1]);
  }
  var g = gesture;
  if (!g) return false;
  if (g.viewTag !== undefined && g.viewTag !== tag) return false;
  var touch = firstTouch(touches);
  var p = touch ? pointInCatcher(tag, touch, view) : null;
  if (!p) p = g.last || g.start;
  g.last = p;
  if (g.type === "indicator") moveIndicator(g, p[0], p[1], phase);
  else if (g.type === "mini") moveMini(g, p[0], p[1], phase);
  else if (g.type === "corner") moveCorner(g, p[0], p[1], phase);
  else if (g.type === "ear") moveEar(g, p[0], p[1], phase);
  else if (g.type === "outside") {
    var dx = p[0] - g.start[0], dy = p[1] - g.start[1];
    if (Math.sqrt(dx * dx + dy * dy) > 24) g.moved = true;
    if (phase === 3 && !g.moved) finishOutside();
  } else if (g.type === "menu") {
    var mdx = p[0] - g.start[0], mdy = p[1] - g.start[1];
    if (Math.sqrt(mdx * mdx + mdy * mdy) > 24) g.moved = true;
    finishMenuTouch(g, p[0], p[1], phase);
  } else if (g.type === "panel") {
    var pdx = p[0] - g.start[0], pdy = p[1] - g.start[1];
    if (Math.sqrt(pdx * pdx + pdy * pdy) > 24) g.moved = true;
    finishPanelTouch(g, p[0], p[1], phase);
  }
  if (phase === 3 || phase === 4) {
    var wasMini = g.type === "mini";
    var wasCorner = g.type === "corner";
    if (gesture === g) gesture = null;
    if (wasCorner && phase === 4) hideFan();
    if (wasMini && phase === 4 && g.moved && g.win && windows.indexOf(g.win) >= 0) {
      g.win.miniPos = [g.startFrame[0], g.startFrame[1]];
      animateWin(g.win, g.startFrame, "mini", null);
    }
  }
  return true;
}
function installTouchHooks() {
  var defs = [
    ["touchesBegan:withEvent:", 0],
    ["touchesMoved:withEvent:", 1],
    ["touchesEnded:withEvent:", 3],
    ["touchesCancelled:withEvent:", 4]
  ];
  var okCount = 0;
  for (var i = 0; i < defs.length; i++) {
    (function (sel, phase) {
      var ok = false;
      try {
        ok = hook("UIImageView", sel, function (self, orig, touches, event) {
          if (!active) { orig(touches, event); return; }
          var tag = 0;
          try { tag = Number(self.tag()); } catch (e) {}
          var handled = false;
          try { handled = handleResponderTouch(tag, phase, touches, self); }
          catch (e) { noteErr("touch", e); handled = false; }
          if (!handled) orig(touches, event);
        });
      } catch (e) { noteErr("touchHook", e); }
      if (ok) okCount++;
    })(defs[i][0], defs[i][1]);
  }
  safe("hookLog", function () { log("[魅族小窗] 触控钩子 " + okCount + "/4"); });
}
installTouchHooks();

// ---------------- 开关 & 设置变化 ----------------
function applyActive(fromPrefs) {
  var want = switchOn && !!P("enabled", true);
  if (!want) {
    if (active) disableAll();
    return;
  }
  var was = active;
  active = true;
  if (!ensureHost()) {
    // 宿主可能还没就绪（MilkyWay 延迟启动），tick 里会继续尝试
  } else {
    updateBottomHits();
    refreshHitsVisibility();
    updateOutside();
    orderOverlays();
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
  refreshHitsVisibility();
  for (var i = 0; i < bottomHits.length; i++) safe("bh", function () { bottomHits[i].view.setHidden_(true); });
  if (iconCache) { /* 保留缓存 */ }
  log("[魅族小窗] 已停用");
}
function tick() {
  if (!active) return;
  if (!holder) {
    if (ensureHost()) {
      updateOutside();
      refreshHitsVisibility();
      orderOverlays();
    }
  }
}

onSwitch(function (on) {
  switchOn = !!on;
  applyActive(false);
});
onPrefs(function () {
  if (!switchOn || !P("enabled", true)) { if (active) disableAll(); return; }
  if (!active) active = true;
  if (ensureHost()) {
    updateBottomHits();
    refreshHitsVisibility();
    updateOutside();
    orderOverlays();
  }
});
after(1.0, function () { applyActive(true); });
tickTimer = every(1.0, tick);
