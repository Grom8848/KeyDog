'use strict';
// KeyDog Live2D 适配层
// 把 dog.js 里现成的弹簧数值写进 Cubism 参数，保留全部动画语义。
// 模型资源由 tools/pack-models.mjs 打包成 window.KeyDogModels（避免 file:// fetch 的 CORS 限制）。
(function () {
  const R = window.CubismRuntime;
  const PKG = window.KeyDogModels || null;
  const SHADER_PATH = './cubism/shaders/';
  let booted = false, bootError = null;

  function boot() {
    if (booted) return !bootError;
    booted = true;
    if (!R || !R.CubismFramework) { bootError = 'CubismRuntime 未加载'; return false; }
    if (!window.Live2DCubismCore) { bootError = 'CubismCore 未加载'; return false; }
    try {
      // 兼容补丁：最新版 Core 的 csmGetMocVersion 签名是 (moc, bytes)，
      // 5-r.5 Framework 仍按 (bytes) 调用。补一个适配器，返回同一个权威版本号。
      const core = window.Live2DCubismCore;
      const origVersion = core.Version && core.Version.csmGetMocVersion;
      if (origVersion && origVersion.length === 2) {
        core.Version.csmGetMocVersion = function (a, b) {
          if (b !== undefined) return origVersion(a, b);
          const tmp = core.Moc.fromArrayBuffer(a);
          if (!tmp) return 0;
          const v = origVersion(tmp, a);
          try { tmp._release(); } catch (e) { }
          return v;
        };
      }
      const opt = new R.Option();
      opt.logFunction = function () { };
      opt.loggingLevel = 5; // Off
      R.CubismFramework.startUp(opt);
      R.CubismFramework.initialize();
      return true;
    } catch (e) {
      bootError = String(e && e.message || e);
      return false;
    }
  }

  function bytesOf(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function jsonOf(b64) {
    return JSON.parse(new TextDecoder('utf-8').decode(bytesOf(b64)));
  }
  function normalizeKey(p) { return String(p || '').replace(/^\.\//, '').replace(/\\/g, '/'); }

  // 语义名 → 模型里可能的参数名（按优先级）。模型生成器用什么名字都尽量兼容。
  // v2.2.0：修正 headX / headY 的方向语义。
  // 旧版为了「看起来有反应」把 headX 映射到 ParamAngleY、headY 映射到 ParamAngleX，
  // 等于在客户端把轴反着接。模型端已经把 AngleX 做成水平平移、AngleY 做成垂直平移
  // （见 tools/build-models.mjs 的 Warp_Head），这里就该按标准语义直连。
  const ALIASES = {
    headX: ['ParamAngleX', 'ParamHeadYaw', 'ParamHeadX', 'ParamAngleY'],
    headY: ['ParamAngleY', 'ParamHeadPitch', 'ParamHeadY'],
    headRot: ['ParamAngleZ', 'ParamHeadRoll', 'ParamHeadAngleZ'],
    bodyX: ['ParamBodyAngleX', 'ParamBodyX'],
    bodyY: ['ParamBodyAngleY', 'ParamBodyY'],
    bodyZ: ['ParamBodyAngleZ', 'ParamBodyZ', 'ParamBodyAngle'],
    tail: ['ParamTail', 'ParamTailAngle', 'ParamTailZ', 'ParamTailX'],
    earL: ['ParamEarL', 'ParamEarLAngle', 'ParamEar', 'ParamEarL_R'],
    earR: ['ParamEarR', 'ParamEarRAngle', 'ParamEarR_L'],
    eyeL: ['ParamEyeLOpen', 'ParamEyeL', 'ParamEyeLOpenY'],
    eyeR: ['ParamEyeROpen', 'ParamEyeR', 'ParamEyeROpenY'],
    gazeX: ['ParamEyeBallX', 'ParamEyeX', 'ParamEyeBall'],
    gazeY: ['ParamEyeBallY', 'ParamEyeY'],
    mouth: ['ParamMouthOpenY', 'ParamMouthOpen', 'ParamMouthForm'],
    tongue: ['ParamTongue', 'ParamTongueY', 'ParamTongue01'],
    pawL: ['ParamPawL', 'ParamArmL', 'ParamHandL', 'ParamFrontPawL'],
    pawR: ['ParamPawR', 'ParamArmR', 'ParamHandR', 'ParamFrontPawR'],
    legL: ['ParamLegL', 'ParamFootL', 'ParamHindLegL'],
    legR: ['ParamLegR', 'ParamFootR', 'ParamHindLegR'],
    legFL: ['ParamLegFL', 'ParamFrontLegL'],
    legFR: ['ParamLegFR', 'ParamFrontLegR'],
    browL: ['ParamBrowLAngle', 'ParamBrowL'],
    browR: ['ParamBrowRAngle', 'ParamBrowR']
  };

  // 客户端写的是「归一化语义值」(约 -1..1)，模型参数却分两套量纲：
  // 角度类（AngleX/Y/Z、BodyAngleZ）以「度」为单位，其它是 -1..1 的纯比例。
  // v2.1.0 之前这里没有换算，于是往 -30..30 的角度参数里写 1.0 —— 实际只用了 3% 的量程，
  // 头部看起来「完全不动」。v2.2.0 按语义给出量纲，客户端不用关心模型内部单位。
  const UNIT = { headX: 30, headY: 30, headRot: 30, bodyX: 30, bodyY: 30, bodyZ: 12 };

  function findEntry(breed) {
    if (!PKG) return null;
    const m = PKG.manifest || {};
    const bre = m.breeds || m.models || m;
    const e = bre[breed];
    if (e) return e;
    // manifest 可能是数组
    if (Array.isArray(bre)) return bre.find(x => x.id === breed || x.breed === breed) || null;
    return null;
  }

  function pickFile(files, candidates) {
    for (const c of candidates) {
      const k = normalizeKey(c);
      if (files[k] != null) return { key: k, b64: files[k] };
    }
    // 兜底：按文件名后缀找
    const tails = candidates.map(c => normalizeKey(c).split('/').pop());
    for (const k of Object.keys(files)) {
      if (tails.some(t => t && k.endsWith('/' + t))) return { key: k, b64: files[k] };
    }
    return null;
  }

  class DogModel extends R.CubismUserModel {
    constructor(canvas) {
      super();
      this.canvas = canvas;
      this.gl = null;
      this.textureIds = [];
      this.paramIds = Object.create(null);
      this.mapping = Object.create(null);
      this.shaderPath = SHADER_PATH;
      this.viewport = [0, 0, canvas.width, canvas.height];
    }

    async load(breed) {
      const entry = findEntry(breed);
      if (!entry) throw new Error('缺少模型清单项: ' + breed);
      const files = PKG.files || {};
      const stem = entry.stem || entry.model || entry.id || breed;
      const dir = entry.dir ? String(entry.dir).replace(/\/$/, '') + '/' : 'models/' + breed + '/';
      const settingName = entry.model3 || entry.setting || dir + stem + '.model3.json';
      const settingFile = pickFile(files, [settingName, dir + stem + '.model3.json', stem + '.model3.json']);
      if (!settingFile) throw new Error('缺少 model3.json: ' + breed);
      const setting = jsonOf(settingFile.b64);
      const refs = setting.FileReferences || {};
      const mocFile = pickFile(files, [refs.Moc, dir + (refs.Moc || ''), dir + stem + '.moc3', stem + '.moc3']);
      if (!mocFile) throw new Error('缺少 moc3: ' + breed);
      this.loadModel(bytesOf(mocFile.b64).buffer, false);
      const model = this.getModel();
      if (!model) throw new Error('CubismMoc 创建模型失败: ' + breed);

      const gl = this.canvas.getContext('webgl2', {
        alpha: true, premultipliedAlpha: true, antialias: false, depth: true,
        preserveDrawingBuffer: true
      }) || this.canvas.getContext('webgl', {
        alpha: true, premultipliedAlpha: true, antialias: false, depth: true,
        preserveDrawingBuffer: true
      });
      if (!gl) throw new Error('WebGL 上下文不可用');
      this.gl = gl;
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      this.createRenderer(this.canvas.width, this.canvas.height);
      this.getRenderer().startUp(gl);
      this.getRenderer().setIsPremultipliedAlpha(true);
      this.getRenderer().loadShaders(this.shaderPath);
      // Shader 是异步 fetch 的：贴图很少时模型可能比 shader 先就绪，
      // 那时首帧 draw 会静默画出空白。等 shader manager 真正就绪再往下走。
      if (R.CubismShaderManager_WebGL) {
        for (let i = 0; i < 80; i++) {
          const shader = R.CubismShaderManager_WebGL.getInstance().getShader(gl);
          if (shader && shader._isShaderLoaded) break;
          await new Promise(r => setTimeout(r, 25));
        }
      }

      const textures = refs.Textures || [];
      for (let i = 0; i < textures.length; i++) {
        const f = pickFile(files, [textures[i], dir + textures[i]]);
        if (!f) throw new Error('缺少贴图: ' + textures[i]);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const img = new Image();
        img.src = 'data:image/png;base64,' + f.b64;
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('贴图解码失败: ' + textures[i]));
        });
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        this.getRenderer().bindTexture(i, tex);
        this.textureIds.push(tex);
      }
      this.buildMapping();
      this.fit = this.computeFit();
      this.ready = true;
      return this;
    }

    // Mochi 导出的 moc3 里 canvasWidth/Height 常被写成 1x1，
    // 直接用 Framework 默认 modelMatrix 会把模型放到屏幕外。这里按真实顶点范围重新拟合。
    computeFit() {
      const model = this.getModel();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let d = 0; d < model.getDrawableCount(); d++) {
        const v = model.getDrawableVertexPositions(d) || [];
        for (let i = 0; i + 1 < v.length; i += 2) {
          if (v[i] < minX) minX = v[i];
          if (v[i] > maxX) maxX = v[i];
          if (v[i + 1] < minY) minY = v[i + 1];
          if (v[i + 1] > maxY) maxY = v[i + 1];
        }
      }
      if (!Number.isFinite(minX)) return null;
      const w = Math.max(1e-6, maxX - minX), h = Math.max(1e-6, maxY - minY);
      // 视口是 x∈[-ratio, ratio]、y∈[-1, 1]。按短边取缩放并留 6% 边距，
      // 否则宽高比不匹配时（狗比画布宽）会被裁掉耳朵或爪子。
      const ratio = this.canvas.width / Math.max(1, this.canvas.height);
      const margin = 0.94;
      const scale = Math.min((2 * ratio * margin) / w, (2 * margin) / h);
      const tx = -(minX + maxX) * 0.5 * scale;
      const ty = -(minY + maxY) * 0.5 * scale;
      return { scale, tx, ty };
    }

    buildMapping() {
      const model = this.getModel();
      const im = R.CubismFramework.getIdManager();
      // 先读模型真实参数名，再按别名匹配；避免 findId 未注册导致映射全空。
      for (let i = 0; i < model.getParameterCount(); i++) {
        const id = model.getParameterId(i);
        if (id && id.getString) this.paramIds[id.getString()] = true;
      }
      for (const semantic of Object.keys(ALIASES)) {
        for (const name of ALIASES[semantic]) {
          if (this.paramIds[name]) { this.mapping[semantic] = im.getId(name); break; }
        }
      }
    }

    set(semantic, value) {
      if (!this.ready || !Number.isFinite(value)) return;
      const id = this.mapping[semantic];
      if (id) this.getModel().setParameterValueById(id, value * (UNIT[semantic] || 1));
    }

    resize(w, h) {
      if (!this.gl) return;
      this.canvas.width = Math.max(1, Math.round(w));
      this.canvas.height = Math.max(1, Math.round(h));
      this.viewport = [0, 0, this.canvas.width, this.canvas.height];
      this.getRenderer().setRenderState(null, this.viewport);
      // 窗口宽高比变了，适配缩放要跟着重算，否则会裁切或留白
      if (this.ready) this.fit = this.computeFit();
    }

    draw() {
      if (!this.ready) return;
      if (this.gl && this.gl.isContextLost && this.gl.isContextLost()) return;
      const model = this.getModel();
      // v2.2.0 修复：旧版从不清理帧缓冲，每帧都往上一帧上叠。
      // 不透明区域看不出，但半透明边缘（描边、毛发、阴影）会逐帧累积越来越实，
      // 换姿势时还会留下上一帧的残影；透明窗口下尤其明显。
      const gl0 = this.gl;
      if (gl0) {
        gl0.clearColor(0, 0, 0, 0);
        gl0.clear(gl0.COLOR_BUFFER_BIT | gl0.DEPTH_BUFFER_BIT);
      }
      // 不要调用 loadParameters()：它会把参数复位成模型加载时的快照，
      // 等于把 set() 刚写进去的姿态全部丢弃（画面会永远停在初始姿势）。
      // 这里每帧都是绝对赋值，直接 update() 把参数烘焙进网格即可。
      model.update();
      // 视口宽高比参与矩阵，避免非方形窗口把狗拉扁/拉长。
      // multiplyByMatrix(m) 的语义是 m * this，所以先把模型矩阵放进 this，再乘视图矩阵。
      // v2.1.0：矩阵对象复用（原先每帧 new 两个对象 + 两次分配），Idle 时也能省下 GC 抖动。
      const ratio = this.canvas.width / Math.max(1, this.canvas.height);
      const mvp = this._mvp || (this._mvp = new R.CubismMatrix44());
      const view = this._view || (this._view = new R.CubismViewMatrix());
      mvp.loadIdentity();
      if (this.fit) {
        mvp.scale(this.fit.scale, this.fit.scale);
        mvp.translate(this.fit.tx, this.fit.ty);
      } else mvp.multiplyByMatrix(this.getModelMatrix());
      view.setScreenRect(-ratio, ratio, -1, 1);
      view.scale(1, 1);
      mvp.multiplyByMatrix(view);
      this.getRenderer().setMvpMatrix(mvp);
      this.getRenderer().setRenderState(null, this.viewport);
      this.getRenderer().drawModel(this.shaderPath);
    }

    snapshot() {
      try { return this.canvas.toDataURL('image/png'); } catch (e) { return ''; }
    }

    // v2.1.0：真正释放。旧实现只删纹理，模型/渲染器/WebGL 上下文都留着，
    // 反复换犬种或连续改外观会让上下文越攒越多（浏览器上限约 16 个），最后新模型全是黑屏。
    destroy() {
      const gl = this.gl;
      this.ready = false;
      if (!gl) return;
      try { for (const t of this.textureIds) gl.deleteTexture(t); } catch (e) { }
      this.textureIds.length = 0;
      // CubismUserModel.release() 只负责释放并置空 renderer；moc/model 交给 Core 的引用计数与 GC。
      try { this.release(); } catch (e) { }
      try {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();          // 立刻回收上下文，不等 GC
      } catch (e) { }
      this.gl = null;
      this._mvp = null;
      this._view = null;
    }
  }

  window.KeyDogLive2D = {
    get available() { return !!(PKG && R && boot()); },
    get error() { return bootError; },
    hasModel(breed) { return !!findEntry(breed); },
    params(breed) {
      const e = findEntry(breed);
      return e ? (e.params || e.parameters || []) : [];
    },
    async load(breed, canvas) {
      if (!boot()) throw new Error(bootError || 'Live2D 运行时不可用');
      const model = new DogModel(canvas);
      await model.load(breed);
      // 诊断用：保留最近一次加载的实例，方便工具单独驱动参数（不参与渲染逻辑）
      window.KeyDogLive2D._last = model;
      return model;
    }
  };
})();
