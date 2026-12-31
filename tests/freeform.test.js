const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '../source/tweaks/MeizuFreeform/tweak.js'), 'utf8');

function view() {
  const layer = {
    animations: {}, radiusWrites: 0,
    addAnimation_forKey_(anim, key) { this.animations[key] = anim; },
    removeAnimationForKey_(key) { delete this.animations[key]; },
    setCornerRadius_(v) { this.radius = v; this.radiusWrites++; },
    setMasksToBounds_() {},
    presentationLayer() { return this.visible ? { frame: () => this.visible } : null; }
  };
  return {
    layer: () => layer, children: [], gestures: [], writes: 0, moves: 0, transforms: 0,
    subviews() { return this.children; },
    setFrame_(f) { this.frame = [...f]; this.writes++; },
    setBounds_(b) { this.bounds = [...b]; },
    setCenter_(c) { this.center = [...c]; this.moves++; },
    setTransform_(m) { this.transform = [...m]; this.transforms++; },
    setHidden_(h) { this.hidden = h; },
    setAlpha_(v) { this.alpha = v; },
    setUserInteractionEnabled_(v) { this.interactive = v; },
    addSubview_(v) { v.removeFromSuperview(); this.children.push(v); v.parent = this; },
    removeFromSuperview() {
      if (this.parent) this.parent.children = this.parent.children.filter(v => v !== this);
      this.parent = null;
      this.removed = true;
    },
    addGestureRecognizer_(g) { this.gestures.push(g.name()); },
    setBackgroundColor_() {}, setClipsToBounds_() {}, setText_() {}, setImage_() {}, setContentMode_() {},
    bringSubviewToFront_(v) { if (v.parent === this) this.addSubview_(v); },
    sendSubviewToBack_() {}
  };
}

function settings(fg, size = [402, 874], occluded = false, reasons = 0) {
  return {
    fg, size, occluded, reasons, respondsToSelector_: () => true,
    frame() { return [0, 0, ...this.size]; },
    mutableCopy() { return { ...this }; },
    isForeground() { return this.fg; }, setForeground_(v) { this.fg = v; },
    isOccluded() { return this.occluded; }, setOccluded_(v) { this.occluded = v; },
    deactivationReasons() { return this.reasons; }, setDeactivationReasons_(v) { this.reasons = v; }
  };
}

function scene(fg = false) {
  const content = view();
  const presenter = {
    activations: 0, stops: 0, activate() { this.activations++; },
    presentationView: () => content, deactivate() { this.stops++; }, invalidate() {}
  };
  content.respondsToSelector_ = () => false;
  return {
    current: settings(fg), updates: [], valid: true, presenter, content,
    settings() { return this.current; }, isValid() { return this.valid; }, isEqual_(s) { return s === this; },
    updateSettings_withTransitionContext_(s) { this.current = s; this.updates.push(s.fg); },
    uiPresentationManager: () => ({ call: () => presenter })
  };
}

function runtime(nativeGestures = false) {
  const state = { home: false, front: 'app.a', locked: false, switcher: false, now: 10000 };
  const hooks = {}, timers = [], prefs = {}, errors = [], launches = [];
  const animations = {
    animationWithKeyPath_: path => ({
      path, setFromValue_(v) { this.from = v; }, setToValue_(v) { this.to = v; },
      setDuration_(v) { this.duration = v; }, setMass_() {}, setStiffness_() {}, setDamping_() {},
      setPreferredFrameRateRange_(v) { this.range = [...v]; }
    })
  };
  const app = {
    respondsToSelector_: () => true, isShowingHomescreen: () => state.home,
    call: () => state.front && ({ bundleIdentifier: () => state.front }),
    launchApplicationWithIdentifier_suspended_(id, suspended) { launches.push([id, suspended]); return true; }
  };
  const classes = {
    UIImageView: { alloc: () => ({ initWithFrame_: view }) },
    UIApplication: { sharedApplication: () => app },
    SBMainSwitcherViewController: { respondsToSelector_: () => true, sharedInstance: () => ({
      respondsToSelector_: () => true, isMainSwitcherVisible: () => state.switcher
    }) },
    SBLockScreenManager: { sharedInstance: () => ({ respondsToSelector_: () => true, isUILocked: () => state.locked }) },
    NSValue: { valueWithCGPoint_: p => [...p] }, CASpringAnimation: animations, CABasicAnimation: animations,
    CATransaction: { begin() { state.depth++; }, setDisableActions_() {}, commit() { state.depth--; } }
  };
  state.depth = 0;
  const context = vm.createContext({
    cls: name => classes[name], log() {}, whenGone() {}, pref: key => prefs[key], Date: { now: () => state.now },
    hook: (target, action, fn) => { hooks[target] = fn; },
    onSwitch: fn => { hooks.switch = fn; }, onPrefs: fn => { hooks.prefs = fn; },
    after: (seconds, fn) => timers.push({ seconds, fn }), every() {}
  });
  vm.runInContext(script, context);
  timers.length = 0;
  Object.assign(context, {
    active: true, holder: view(), outsideView: view(), uiView: view, uiLabel: view,
    appDisplayName: id => id, clearColor() {}, rgb() {}, white() {}, black() {}, iconFor() {}, vibrate() {},
    noteErr: (label, e) => errors.push(label + ' ' + e),
    lockKeyboardForScene: () => ({ invalidate() { this.released = true; } })
  });
  if (nativeGestures) {
    classes.SBCaptureHardwareButton = { alloc: () => ({ init: () => ({}) }) };
    classes.UIPanGestureRecognizer = classes.UITapGestureRecognizer = classes.UILongPressGestureRecognizer = {
      alloc: () => ({
        initWithTarget_action_(target, action) {
          assert.ok(target);
          assert.equal(action, '_captureButtonGestureRecognizerAction:');
          return { setName_(v) { this.id = v; }, name() { return this.id; }, setMinimumPressDuration_() {} };
        }
      })
    };
    context.uiView = f => { const v = view(); v.setFrame_(f); return v; };
  } else context.addGesture = (kind, name, v) => { v.gestures.push(name); return true; };
  function open(id = 'floating', mode = 'normal', sc = scene()) {
    context.createWin(id, sc, mode, [24, 700]);
    assert.deepEqual(errors, []);
    assert.equal(state.depth, 0);
    return context.windows.find(w => w.bundle === id);
  }
  function fire(win, action, phase, t = [0, 0], v = [0, 0]) {
    hooks.SBCaptureHardwareButton(null, assert.fail, {
      name: () => 'meizu.' + action + '.' + win.id, state: () => phase,
      translationInView_: () => t, velocityInView_: () => v
    });
    assert.deepEqual(errors, []);
    assert.equal(state.depth, 0);
  }
  return { c: context, state, prefs, hooks, timers, open, fire, errors, launches, classes };
}

test('尺寸菜单实际改变比例，保持右侧边缘、控件和原生画布', () => {
  const { c, open, classes, errors } = runtime();
  const w = open('app', 'mini'), first = w.frame.slice();
  const layer = w.box.layer();
  assert.equal(layer.animations['meizu.pos'].path, 'position');
  assert.equal(layer.animations['meizu.scale'].path, 'transform.scale');
  assert.equal(typeof layer.animations['meizu.scale'].from, 'number');
  function choose(value) {
    c.menuState = { win: w, overlay: view(), buttons: [{ action: 'size', value, rect: [0, 0, 40, 40] }] };
    c.menuGesture({ state: () => 3, locationInView_: () => [10, 10] });
  }
  choose('小');
  assert.ok(w.frame[2] < first[2]);
  classes.CASpringAnimation = null;
  choose('大');
  assert.ok(w.frame[2] > first[2]);
  assert.equal(w.frame[0] + w.frame[2], first[0] + first[2]);
  assert.equal(w.miniBar.hidden, false);
  assert.equal(w.miniClose.hidden, false);
  assert.equal(w.pview.writes, 1);
  assert.equal(w.pview.transform, undefined);
  assert.equal(w.presenter.activations, 1);
  assert.equal(w.presenter.stops, 0);
  assert.deepEqual(errors, []);
});

test('切换应用、回桌面和进入多任务只收起一次，恢复焦点，不重建画面', () => {
  const { c, state, hooks, timers, open, fire } = runtime();
  const a = open('one'), b = open('two'), lock = a.keyboardLock;
  c.observeDisplay();
  assert.equal(a.mode, 'normal');
  state.front = null;
  c.observeDisplay();
  assert.equal(a.mode, 'normal');
  state.front = 'app.b';
  hooks.SpringBoard(null, () => {});
  timers.shift().fn();
  assert.equal(a.mode, 'mini');
  assert.equal(b.mode, 'mini');
  assert.ok(a.frame[0] >= b.frame[0] + b.frame[2]);
  assert.equal(c.outsideView.hidden, true);
  assert.ok(lock.released);
  c.checkScene(a);
  assert.equal(a.keyboardLock, null);
  fire(a, 'mini.tap', 3);
  c.observeDisplay();
  assert.equal(a.mode, 'normal');
  assert.ok(a.keyboardLock);
  state.home = true;
  c.observeDisplay();
  assert.equal(a.mode, 'mini');
  fire(a, 'mini.bartap', 3);
  c.observeDisplay();
  assert.equal(a.mode, 'normal');
  state.switcher = true;
  c.observeDisplay();
  assert.equal(a.mode, 'mini');
  assert.equal(a.presenter.activations, 1);
  assert.deepEqual(a.scene.updates, [true]);
});

test('后台设置只对当前场景生效，保留其他字段，锁屏和关闭后放行', () => {
  const { c, hooks, state, open } = runtime();
  const w = open('one', 'normal', scene(true));
  const change = settings(false, [874, 402], true, 8);
  function update(sc, input) {
    const calls = [];
    hooks.FBScene(sc, (...args) => calls.push(args), input, {}, () => {});
    assert.equal(calls.length, 1);
    return calls[0];
  }
  assert.deepEqual(update(scene(), change), []);
  assert.deepEqual(update(w.scene, settings(true)), []);
  const args = update(w.scene, change);
  assert.equal(args.length, 1);
  assert.equal(args[0].fg, true);
  assert.equal(args[0].occluded, false);
  assert.equal(args[0].reasons, 0);
  assert.deepEqual(args[0].size, change.size);
  assert.equal(change.fg, false);
  state.locked = true;
  assert.deepEqual(update(w.scene, change), []);
  state.locked = false;
  c.closeWin(w);
  assert.deepEqual(update(w.scene, change), []);
  assert.deepEqual(w.scene.updates, [false]);
});

test('稳定状态不重复写前台，失效后仅在有替代场景时交接', () => {
  const { c, open } = runtime();
  const w = open(), old = w.scene;
  c.checkScene(w);
  c.checkScene(w);
  assert.deepEqual(old.updates, [true]);
  old.current = settings(false);
  c.checkScene(w);
  assert.deepEqual(old.updates, [true, true]);
  old.valid = false;
  c.sceneOf = () => null;
  c.checkScene(w);
  assert.equal(old.presenter.stops, 0);
  const next = scene();
  c.sceneOf = () => next;
  c.checkScene(w);
  assert.equal(old.presenter.stops, 1);
  assert.equal(w.pview, next.content);
  assert.equal(w.presenter.activations, 1);
});

test('手柄跟手，可取消，快速轻扫触发，横向误触不切换', () => {
  const { c, open, fire } = runtime();
  const w = open(), normal = [...w.frame];
  fire(w, 'handle.pan', 1);
  fire(w, 'handle.pan', 2, [0, -62]);
  assert.ok(w.frame[2] < normal[2]);
  fire(w, 'handle.pan', 4, [0, -62]);
  assert.deepEqual([...w.frame], normal);
  fire(w, 'handle.pan', 1);
  fire(w, 'handle.pan', 3, [80, -26]);
  assert.equal(w.mode, 'normal');
  fire(w, 'handle.pan', 1);
  fire(w, 'handle.pan', 3, [0, -10], [0, -450]);
  assert.equal(w.mode, 'mini');
  const layer = w.box.layer();
  layer.visible = [50, 200, 200, 435];
  fire(w, 'mini.tap', 3);
  assert.deepEqual(layer.animations['meizu.pos'].from, [150, 417.5]);
  assert.equal(layer.animations['meizu.scale'].from, 200 / w.sceneSize[0]);
  assert.equal(c.outsideView.hidden, false);
});

test('迷你窗本体拖动，取消、惯性、边缘阻尼、贴边和恢复', () => {
  const { open, fire } = runtime();
  const w = open('app', 'mini'), start = [...w.frame];
  assert.ok(w.miniOverlay.gestures.includes('meizu.mini.drag.' + w.id));
  fire(w, 'mini.drag', 1);
  fire(w, 'mini.drag', 2, [-44, -65]);
  assert.equal(w.frame[0], start[0] - 44);
  fire(w, 'mini.drag', 4);
  assert.deepEqual([...w.frame], start);
  fire(w, 'mini.drag', 1);
  fire(w, 'mini.drag', 3, [-44, -65], [-220, 0]);
  assert.ok(w.frame[0] < start[0] - 44);
  fire(w, 'mini.drag', 1);
  fire(w, 'mini.drag', 2, [-500, -100]);
  assert.ok(w.frame[0] < 0 && w.frame[0] > -w.frame[2]);
  fire(w, 'mini.drag', 3, [-500, -100]);
  assert.equal(w.mode, 'docked');
  assert.equal(w.dockSide, 'left');
  assert.ok(w.frame[0] + w.frame[2] < 0);
  const y = w.frame[1];
  fire(w, 'ear.tap', 3);
  assert.equal(w.mode, 'mini');
  assert.equal(w.frame[0], 10);
  assert.equal(w.frame[1], y);
  assert.equal(w.presenter.activations, 1);
  assert.equal(w.pview.writes, 1);
});

test('横屏手势保持侧边手柄旋转，转屏后取消旧手势', () => {
  const { c, open, fire } = runtime();
  const w = open();
  fire(w, 'handle.pan', 1);
  c.activeOrientation = () => 3;
  c.hostBounds = () => [0, 0, 402, 874];
  c.rawScreenBounds = () => [0, 0, 874, 402];
  w.scene.current.size = [874, 402];
  c.applyOrientation(false);
  fire(w, 'handle.pan', 3, [0, -60]);
  assert.equal(w.mode, 'normal');
  fire(w, 'handle.pan', 1);
  fire(w, 'handle.pan', 2, [0, -12]);
  assert.deepEqual(w.handle.transform, [0, 1, -1, 0, 0, 0]);
  assert.deepEqual(w.pview.frame, [0, 0, 874, 402]);
  assert.ok(w.frame[3] < 402);
});

test('全屏交接不把应用送回后台，延时关闭不会误伤新窗口', () => {
  const { c, open, fire, launches, timers } = runtime();
  const w = open('full');
  fire(w, 'handle.pan', 1);
  fire(w, 'handle.pan', 3, [0, 44]);
  assert.deepEqual(launches, [['full', false]]);
  assert.deepEqual(w.scene.updates, [true]);
  assert.equal(w.presenter.stops, 1);
  const a = open('one', 'mini');
  fire(a, 'minclose', 3);
  c.closeAllWins();
  const b = open('one');
  timers.shift().fn();
  assert.equal(a.presenter.stops, 1);
  assert.equal(b.presenter.stops, 0);
  assert.equal(c.windows.length, 1);
});

test('启动过程中回桌面直接以迷你窗打开，停用会取消未完成的启动', () => {
  const { c, state, timers, hooks } = runtime();
  c.sceneOf = () => null;
  c.openAppInWindow('one');
  state.home = true;
  c.observeDisplay();
  c.sceneOf = () => scene();
  timers.shift().fn();
  assert.equal(c.windows[0].mode, 'mini');
  c.sceneOf = () => null;
  c.openAppInWindow('two');
  c.refreshCornerVisibility = () => {};
  hooks.switch(false);
  c.active = true;
  c.sceneOf = () => scene();
  timers.shift().fn();
  assert.equal(c.windows.length, 0);
});

test('不同屏幕方向和应用宽高比下三档递增且内容等比、可见', () => {
  const { c } = runtime();
  for (const [width, height] of [[375, 667], [402, 874], [430, 932], [667, 375], [874, 402]]) {
    c.currentScreen = [0, 0, width, height];
    c.currentOrient = width > height ? 3 : 1;
    for (const aspect of [874 / 402, 402 / 874, 16 / 9, 9 / 16, 1]) {
      let previous = 0;
      for (const sizeKey of ['小', '中', '大']) {
        const w = { aspect, sizeKey };
        const [x, y, bw, bh] = c.computeMiniFrame(w);
        assert.ok(bw > previous);
        assert.ok(Math.abs(bh / bw - aspect) < 1e-8);
        assert.ok(x >= 8 && y >= 28 && x + bw <= width - 8 && y + bh <= height - 36);
        previous = bw;
      }
    }
  }
});

test('延迟转屏信号只重排一次，偏好变更仅影响未单独设定尺寸的窗口', () => {
  const { open, c, prefs, hooks, errors } = runtime();
  const a = open('one', 'mini'), b = open('two', 'mini');
  b.sizeKey = '中';
  const width = a.frame[2];
  c.refreshCornerVisibility = () => {};
  prefs.bubbleSize = '小';
  hooks.prefs();
  assert.ok(a.frame[2] < width);
  assert.equal(b.frame[2], width);
  a.scene.current.size = [874, 402];
  c.checkScene(a);
  c.checkScene(a);
  assert.ok(a.frame[2] > a.frame[3]);
  assert.deepEqual(a.pview.frame, [0, 0, 874, 402]);
  assert.equal(a.pview.writes, 2);
  assert.deepEqual(errors, []);
});

test('从耳朵拖出时可以反悔，短促向内轻扫恢复', () => {
  const { open, fire } = runtime();
  const w = open('app', 'mini');
  fire(w, 'mini.drag', 1);
  fire(w, 'mini.drag', 3, [48, 0]);
  assert.equal(w.mode, 'docked');
  const startX = w.frame[0];
  fire(w, 'ear.pan', 1);
  fire(w, 'ear.pan', 2, [-50, 0]);
  assert.ok(w.frame[0] < startX);
  fire(w, 'ear.pan', 4);
  assert.equal(w.frame[0], startX);
  assert.equal(w.mode, 'docked');
  fire(w, 'ear.pan', 1);
  fire(w, 'ear.pan', 3, [-14, 0], [-480, 0]);
  assert.equal(w.mode, 'mini');
  assert.equal(w.presenter.activations, 1);
});

test('扇形手势在分界处不反复切换，取消不打开应用', () => {
  const { c, launches } = runtime();
  const cells = [{ view: view() }, { view: view() }, { view: view() }];
  c.fanState = { side: 'left', axis: 'side', pivot: [0, 0], maxAng: 60, cells, selected: -1, panSide: 'left' };
  c.updateFanSelection(100, 0);
  assert.equal(c.fanState.selected, 1);
  c.updateFanSelection(100, 65);
  assert.equal(c.fanState.selected, 1);
  c.updateFanSelection(100, 90);
  assert.equal(c.fanState.selected, 2);
  c.sideFanPan({ state: () => 4 });
  assert.equal(c.fanState, null);
  assert.deepEqual(launches, []);
});

function dispatchPan(hooks, name, state, point, translation = [0, 0]) {
  hooks.SBCaptureHardwareButton(null, assert.fail, {
    name: () => name, state: () => state, locationInView_: () => point, translationInView_: () => translation
  });
}

test('桌面两侧热区注册、按下、滑选、松手与再次展开，复用准备好的菜单', () => {
  const { c, state, hooks, errors, prefs } = runtime(true);
  state.home = true;
  prefs.fanApps = 'first,second,third';
  const opened = [];
  c.openAppInWindow = id => opened.push(id);
  c.refreshCornerVisibility();
  assert.equal(Object.keys(c.cornerFans).length, 0, '不要在启用时预建扇形菜单');
  assert.equal(c.cornerHits.length, 2);
  for (const hit of c.cornerHits) {
    const left = hit.side === 'L', side = left ? 'left' : 'right';
    const name = hit.view.gestures[0];
    assert.equal(name, 'meizu.corner.' + hit.side);
    assert.equal(hit.view.hidden, false);
    const x = left ? 26 : 376;
    assert.ok(c.pointIn(hit.view.frame, x, 820));
    dispatchPan(hooks, name, 1, [x, 820]);
    assert.equal(c.fanState, null);
    dispatchPan(hooks, name, 2, [x, 750]);
    const cached = c.cornerFans[side];
    assert.ok(cached);
    assert.equal(c.fanState, cached);
    assert.equal(c.fanState.side, side);
    assert.equal(c.holder.children.at(-1), cached.overlay);
    assert.equal(cached.overlay.interactive, false);
    assert.equal(cached.selected, 0);
    const target = cached.cells[1].center;
    dispatchPan(hooks, name, 2, target);
    dispatchPan(hooks, name, 3, target);
    assert.equal(c.fanState, null);
    assert.equal(c.cornerPan, null);
    assert.equal(cached.overlay.parent, null);
    dispatchPan(hooks, name, 1, [x, 820]);
    dispatchPan(hooks, name, 2, target);
    assert.equal(c.fanState, cached);
    dispatchPan(hooks, name, 4, target);
    assert.equal(c.fanState, null);
  }
  assert.deepEqual(opened, ['second', 'second']);
  assert.deepEqual(errors, []);
});

test('回桌面立即恢复触控区，兼容桌面信号延迟，尊重左右独立设置和锁屏', () => {
  const { c, state, prefs, hooks, timers, errors } = runtime(true);
  c.refreshCornerVisibility();
  assert.ok(c.cornerHits.every(h => h.view.hidden));
  assert.equal(c.sideBar.hidden, false);
  state.front = null;
  prefs.cornerLeft = false;
  hooks.SpringBoard(null, () => {});
  timers.shift().fn();
  assert.equal(c.cornerHits[0].view.hidden, true);
  assert.equal(c.cornerHits[1].view.hidden, false);
  assert.equal(c.sideBar.hidden, true);
  state.home = true;
  prefs.cornerLeft = true;
  c.refreshCornerVisibility();
  assert.ok(c.cornerHits.every(h => !h.view.hidden));
  state.locked = true;
  c.refreshCornerVisibility();
  assert.ok(c.cornerHits.every(h => h.view.hidden));
  assert.deepEqual(errors, []);
});

test('缺少首个回调仍能展开，快速滑动只有开始和结束也能选择，取消时不启动', () => {
  const { c, hooks, errors, state } = runtime(true);
  state.home = true;
  c.refreshCornerVisibility();
  const name = c.cornerHits[0].view.gestures[0];
  const opened = [];
  c.openAppInWindow = id => opened.push(id);
  dispatchPan(hooks, name, 2, [28, 690]);
  assert.equal(c.fanState.selected, 0);
  dispatchPan(hooks, name, 5, [28, 690]);
  assert.equal(c.fanState, null);
  dispatchPan(hooks, name, 1, [26, 835]);
  dispatchPan(hooks, name, 3, [28, 690]);
  assert.deepEqual(opened, ['com.tencent.xin']);
  assert.deepEqual(errors, []);
});

test('手柄和迷你窗连续拖动各 120 次，每次只写外层变换，释放后恢复，且不调用高刷原生桥接', () => {
  for (const mode of ['normal', 'mini']) {
    const { c, open, fire, state, classes, errors } = runtime(true);
    let linkCalls = 0;
    classes.UIScreen = { mainScreen: () => ({ maximumFramesPerSecond: () => 120 }) };
    classes.UIUpdateLink = { respondsToSelector_: () => true, updateLinkForView_: () => { linkCalls++; throw Error('native API unsafe'); } };
    const w = open('sample', mode);
    assert.equal(w.box.layer().animations['meizu.pos'].range, undefined);
    assert.equal(linkCalls, 0);
    state.now += 500;
    const kind = mode === 'mini' ? 'mini.drag' : 'handle.pan';
    const initial = [...w.frame];
    fire(w, kind, 1);
    assert.equal(c.activeDrags, 1);
    const writes = () => [w.box, w.handle, w.miniBar, w.miniClose, w.pview].map(v =>
      v.moves + v.transforms + v.writes + v.layer().radiusWrites);
    const before = writes(), start = w.group.transforms;
    for (let i = 1; i <= 120; ++i) {
      fire(w, kind, 2, [-i * 0.3, -i * 0.7]);
      const [s, , , , tx, ty] = w.group.transform;
      const [cx, cy] = w.group.center;
      assert.ok(Math.abs(cx + (initial[0] - cx) * s + tx - w.frame[0]) < 0.001);
      assert.ok(Math.abs(cy + (initial[1] - cy) * s + ty - w.frame[1]) < 0.001);
    }
    assert.equal(w.group.transforms - start, 120);
    assert.deepEqual(writes(), before);
    fire(w, kind, 4);
    assert.deepEqual(w.group.transform, [1, 0, 0, 1, 0, 0]);
    assert.deepEqual([...w.frame], initial);
    assert.equal(linkCalls, 0);
    assert.equal(c.activeDrags, 0);
    assert.deepEqual(errors, []);
  }
});

test('正在拖动时切后台和关闭窗口均清理拖动状态，60 Hz 设备由系统决定刷新率', () => {
  const { c, state, classes, open, fire, errors } = runtime();
  classes.UIScreen = { mainScreen: () => ({ maximumFramesPerSecond: () => 60 }) };
  const w = open();
  assert.equal(w.box.layer().animations['meizu.scale'].range, undefined);
  fire(w, 'handle.pan', 1, [0, -20]);
  state.home = true;
  c.observeDisplay();
  assert.equal(w.mode, 'mini');
  assert.equal(c.activeDrags, 0);
  assert.deepEqual(w.group.transform, [1, 0, 0, 1, 0, 0]);
  fire(w, 'mini.drag', 1, [-6, 0]);
  c.closeWin(w);
  assert.equal(c.activeDrags, 0);
  assert.equal(w.group.parent, null);
  assert.deepEqual(errors, []);
});

test('宿主启用不创建 UIUpdateLink 或预热菜单，首次手势按需创建，横屏重算，禁用时隐藏热区', () => {
  const { c, hooks, prefs, state, timers, classes, errors } = runtime(true);
  state.home = true;
  c.holder = null;
  c.hostScene = () => ({ windows: () => [] });
  c.activeOrientation = () => 1;
  c.rawScreenBounds = c.hostBounds = () => [0, 0, 402, 874];
  const host = view();
  host.setWindowLevel_ = () => {};
  classes.SBFTouchPassThroughWindow = {
    alloc: () => ({ initWithWindowScene_role_debugName_: () => host })
  };
  let linkCalls = 0;
  classes.UIScreen = { mainScreen: () => ({ maximumFramesPerSecond: () => 120, bounds: () => [0, 0, 402, 874] }) };
  classes.UIUpdateLink = { respondsToSelector_: () => true, updateLinkForView_: () => { linkCalls++; throw Error('native API unsafe'); } };
  c.applyActive();
  assert.equal(host.hidden, false);
  assert.equal(linkCalls, 0);
  assert.ok(c.cornerHits.every(hit => hit.view.parent === host && hit.visible));
  assert.equal(timers.length, 0);
  assert.equal(Object.keys(c.cornerFans).length, 0);
  c.showFan('right', null, 'corner');
  const old = c.cornerFans.right;
  assert.ok(old);
  assert.equal(c.cornerFans.left, undefined);
  c.hideFan();
  c.activeOrientation = () => 3;
  c.rawScreenBounds = () => [0, 0, 874, 402];
  state.now += 200;
  c.tick();
  assert.ok(c.pointIn(c.cornerHits[1].view.frame, 848, 350));
  assert.equal(Object.keys(c.cornerFans).length, 0);
  c.showFan('right', null, 'corner');
  assert.notEqual(c.cornerFans.right, old);
  assert.deepEqual([...c.cornerFans.right.pivot], [856, 384]);
  assert.equal(linkCalls, 0);
  prefs.enabled = false;
  hooks.prefs();
  assert.ok(c.cornerHits.every(hit => hit.view.hidden));
  assert.deepEqual(errors, []);
});

test('宿主初始化部分失败时保持隐藏，不循环创建，重新开关可恢复', () => {
  const { c, hooks, state, classes, errors } = runtime(true);
  state.home = true;
  c.holder = null;
  c.hostScene = () => ({ windows: () => [] });
  c.activeOrientation = () => 1;
  c.rawScreenBounds = c.hostBounds = () => [0, 0, 402, 874];
  let calls = 0;
  const hosts = [];
  classes.SBFTouchPassThroughWindow = { alloc: () => ({
    initWithWindowScene_role_debugName_: () => {
      const host = view();
      hosts.push(host);
      calls++;
      host.setWindowLevel_ = v => { host.level = v; };
      if (calls === 1) host.setBackgroundColor_ = () => { throw Error('bridge failure'); };
      return host;
    }
  }) };
  c.applyActive();
  assert.equal(hosts[0].hidden, true);
  assert.equal(hosts[0].level, 0);
  assert.equal(c.holder, null);
  assert.equal(c.hostSetupFailed, true);
  c.tick(); c.tick();
  assert.equal(calls, 1);
  assert.match(errors[0], /hostSetup.*bridge failure/);
  hooks.switch(false);
  hooks.switch(true);
  assert.equal(calls, 2);
  assert.equal(hosts[1].hidden, false);
  assert.equal(c.hostSetupFailed, false);
});

test('App 侧栏点按与滑选保持可用，不借用桌面手势状态', () => {
  const { c, hooks, errors } = runtime(true);
  c.refreshCornerVisibility();
  const opened = [];
  c.openAppInWindow = id => opened.push(id);
  hooks.SBCaptureHardwareButton(null, assert.fail, {
    name: () => 'meizu.sidebar.tap', state: () => 3
  });
  assert.equal(c.fanState.overlay.interactive, true);
  c.hideFan();
  dispatchPan(hooks, 'meizu.sidebar.pan', 1, [388, 600]);
  const first = c.fanState.cells[0].center;
  dispatchPan(hooks, 'meizu.sidebar.pan', 2, first);
  dispatchPan(hooks, 'meizu.sidebar.pan', 3, first);
  assert.deepEqual(opened, ['com.tencent.xin']);
  assert.equal(c.cornerPan, null);
  assert.deepEqual(errors, []);
});
