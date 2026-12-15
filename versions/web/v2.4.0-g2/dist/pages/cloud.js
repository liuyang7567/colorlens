(() => {
  // src/common.mjs
  var encoder = new TextEncoder();
  var uid = () => crypto.randomUUID().replaceAll("-", "");
  var now = () => (/* @__PURE__ */ new Date()).toISOString();
  var hex = (bytes) => Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
  var sha = async (value) => hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value));
  function unbase64(value) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
    const binary = atob(value), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  function base64(bytes) {
    let result = "";
    for (let offset = 0; offset < bytes.length; offset += 32768) result += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(result);
  }
  var AppError = class extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  };
  function check(condition, message, status = 400) {
    if (!condition) throw new AppError(status, message);
  }
  function text(value, maximum2, label = "\u5185\u5BB9", required = false) {
    check(typeof value === "string" && value.length <= maximum2 && !value.includes("\0") && (!required || value.trim()), `${label}\u683C\u5F0F\u9519\u8BEF\u6216\u8D85\u51FA ${maximum2} \u5B57\u3002`);
    return value;
  }
  var escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

  // web/transport.mjs
  async function request(path, payload, options = {}) {
    let response;
    try {
      response = await fetch(path, { ...payload === void 0 ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json", "X-ColorLens-Token": window.COLORLENS?.token || "" }, body: JSON.stringify(payload) }, ...options.signal ? { signal: options.signal } : {} });
    } catch (error) {
      if (error.name !== "TypeError") throw error;
      throw new Error(payload === void 0 ? "\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002" : "\u672A\u6536\u5230\u670D\u52A1\u5668\u786E\u8BA4\u3002\u8BF7\u68C0\u67E5\u7F51\u7EDC\uFF0C\u5E76\u6838\u5BF9\u64CD\u4F5C\u7ED3\u679C\u3002", { cause: error });
    }
    let content;
    try {
      content = await response.json();
    } catch {
      throw new Error("\u670D\u52A1\u5668\u672A\u8FD4\u56DE\u6709\u6548\u5185\u5BB9\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002");
    }
    if (!response.ok) {
      const error = new Error(content.error || "\u8BF7\u6C42\u672A\u5B8C\u6210\u3002");
      error.status = response.status;
      error.detail = content;
      throw error;
    }
    return content;
  }
  async function uploadFile(entry, filename, bytes, onProgress) {
    const ticket = await request("/api/files/begin", { id: entry.id, revision: entry.revision, filename, size: bytes.length, sha256: await sha(bytes) });
    try {
      onProgress?.(0, bytes.length, ticket.id);
      for (let position = 0; position < ticket.chunks; position++) {
        const end = Math.min((position + 1) * 786432, bytes.length);
        await request("/api/files/chunk", { upload_id: ticket.id, position, data: base64(bytes.subarray(position * 786432, end)) });
        onProgress?.(end, bytes.length, ticket.id);
      }
      const result = await request("/api/files/finish", { upload_id: ticket.id, revision: entry.revision });
      return { entry: result, file: result.attachments.find((item) => item.id === ticket.id) };
    } catch (error) {
      await request("/api/files/cancel", { upload_id: ticket.id }).catch(() => {
      });
      throw error;
    }
  }
  async function getBytes(id) {
    const response = await fetch("/api/notebook/attachment/" + id, { cache: "no-store" });
    if (!response.ok) throw new Error((await response.json()).error || "\u9644\u4EF6\u8BFB\u53D6\u5931\u8D25\u3002");
    return new Uint8Array(await response.arrayBuffer());
  }
  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }

  // web/action-dialog.mjs
  function mountActionDialog() {
    const dialog2 = document.createElement("dialog");
    dialog2.id = "note-action-dialog";
    dialog2.setAttribute("aria-labelledby", "note-action-title");
    dialog2.setAttribute("aria-describedby", "note-action-description");
    dialog2.innerHTML = `
    <form method="dialog">
      <div class="dialog-header"><h2 id="note-action-title"></h2></div>
      <p id="note-action-description" class="dialog-description"></p>
      <label id="note-action-reason-field"><span>\u4FEE\u8BA2\u539F\u56E0</span>
        <input id="note-action-reason" type="text" maxlength="1000" required>
      </label>
      <div class="cloud-actions">
        <button class="button secondary" id="note-action-cancel" type="button" autofocus>\u53D6\u6D88</button>
        <button class="button primary" id="note-action-confirm" type="submit" value="confirmed"></button>
      </div>
    </form>`;
    document.body.append(dialog2);
    const reason = dialog2.querySelector("#note-action-reason");
    const reasonField = dialog2.querySelector("#note-action-reason-field");
    dialog2.querySelector("#note-action-cancel").onclick = () => dialog2.close();
    let pending = false;
    return (title, description, { collectReason = false, reasonLabel = "\u4FEE\u8BA2\u539F\u56E0", minimumReasonLength = 1, invoker } = {}) => {
      if (pending) return Promise.resolve(null);
      dialog2.querySelector("#note-action-title").textContent = title;
      dialog2.querySelector("#note-action-description").textContent = description;
      dialog2.querySelector("#note-action-confirm").textContent = title;
      reasonField.hidden = !collectReason;
      reasonField.querySelector("span").textContent = reasonLabel;
      reason.disabled = !collectReason;
      reason.value = "";
      reason.pattern = "\\s*\\S(?:.*\\S){" + (minimumReasonLength - 1) + ",}\\s*";
      dialog2.returnValue = "";
      dialog2.showModal();
      pending = true;
      if (collectReason) reason.focus();
      return new Promise((resolve) => {
        dialog2.addEventListener("close", () => {
          pending = false;
          if (dialog2.returnValue !== "confirmed") {
            invoker?.focus({ preventScroll: true });
            resolve(null);
            return;
          }
          resolve(collectReason ? reason.value.trim() : true);
        }, { once: true });
      });
    };
  }

  // node_modules/fflate/esm/browser.js
  var ch2 = {};
  var wk = (function(c, id, msg, transfer, cb) {
    var w = new Worker(ch2[id] || (ch2[id] = URL.createObjectURL(new Blob([
      c + ';addEventListener("error",function(e){e=e.error;postMessage({$e$:[e.message,e.code,e.stack]})})'
    ], { type: "text/javascript" }))));
    w.onmessage = function(e) {
      var d = e.data, ed = d.$e$;
      if (ed) {
        var err2 = new Error(ed[0]);
        err2["code"] = ed[1];
        err2.stack = ed[2];
        cb(err2, null);
      } else
        cb(null, d);
    };
    w.postMessage(msg, transfer);
    return w;
  });
  var u8 = Uint8Array;
  var u16 = Uint16Array;
  var i32 = Int32Array;
  var fleb = new u8([
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    1,
    2,
    2,
    2,
    2,
    3,
    3,
    3,
    3,
    4,
    4,
    4,
    4,
    5,
    5,
    5,
    5,
    0,
    /* unused */
    0,
    0,
    /* impossible */
    0
  ]);
  var fdeb = new u8([
    0,
    0,
    0,
    0,
    1,
    1,
    2,
    2,
    3,
    3,
    4,
    4,
    5,
    5,
    6,
    6,
    7,
    7,
    8,
    8,
    9,
    9,
    10,
    10,
    11,
    11,
    12,
    12,
    13,
    13,
    /* unused */
    0,
    0
  ]);
  var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var freb = function(eb, start) {
    var b = new u16(31);
    for (var i = 0; i < 31; ++i) {
      b[i] = start += 1 << eb[i - 1];
    }
    var r = new i32(b[30]);
    for (var i = 1; i < 30; ++i) {
      for (var j = b[i]; j < b[i + 1]; ++j) {
        r[j] = j - b[i] << 5 | i;
      }
    }
    return { b, r };
  };
  var _a = freb(fleb, 2);
  var fl = _a.b;
  var revfl = _a.r;
  fl[28] = 258, revfl[258] = 28;
  var _b = freb(fdeb, 0);
  var fd = _b.b;
  var revfd = _b.r;
  var rev = new u16(32768);
  for (i = 0; i < 32768; ++i) {
    x = (i & 43690) >> 1 | (i & 21845) << 1;
    x = (x & 52428) >> 2 | (x & 13107) << 2;
    x = (x & 61680) >> 4 | (x & 3855) << 4;
    rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
  }
  var x;
  var i;
  var hMap = (function(cd, mb, r) {
    var s = cd.length;
    var i = 0;
    var l = new u16(mb);
    for (; i < s; ++i) {
      if (cd[i])
        ++l[cd[i] - 1];
    }
    var le = new u16(mb);
    for (i = 1; i < mb; ++i) {
      le[i] = le[i - 1] + l[i - 1] << 1;
    }
    var co;
    if (r) {
      co = new u16(1 << mb);
      var rvb = 15 - mb;
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          var sv = i << 4 | cd[i];
          var r_1 = mb - cd[i];
          var v = le[cd[i] - 1]++ << r_1;
          for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
            co[rev[v] >> rvb] = sv;
          }
        }
      }
    } else {
      co = new u16(s);
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          co[i] = rev[le[cd[i] - 1]++] >> 15 - cd[i];
        }
      }
    }
    return co;
  });
  var flt = new u8(288);
  for (i = 0; i < 144; ++i)
    flt[i] = 8;
  var i;
  for (i = 144; i < 256; ++i)
    flt[i] = 9;
  var i;
  for (i = 256; i < 280; ++i)
    flt[i] = 7;
  var i;
  for (i = 280; i < 288; ++i)
    flt[i] = 8;
  var i;
  var fdt = new u8(32);
  for (i = 0; i < 32; ++i)
    fdt[i] = 5;
  var i;
  var flm = /* @__PURE__ */ hMap(flt, 9, 0);
  var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
  var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
  var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
  var max = function(a) {
    var m = a[0];
    for (var i = 1; i < a.length; ++i) {
      if (a[i] > m)
        m = a[i];
    }
    return m;
  };
  var bits = function(d, p, m) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
  };
  var bits16 = function(d, p) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
  };
  var shft = function(p) {
    return (p + 7) / 8 | 0;
  };
  var slc = function(v, s, e) {
    if (s == null || s < 0)
      s = 0;
    if (e == null || e > v.length)
      e = v.length;
    return new u8(v.subarray(s, e));
  };
  var ec = [
    "unexpected EOF",
    "invalid block type",
    "invalid length/literal",
    "invalid distance",
    "stream finished",
    "no stream handler",
    ,
    // determined by compression function
    "no callback",
    "invalid UTF-8 data",
    "extra field too long",
    "date not in range 1980-2099",
    "filename too long",
    "stream finishing",
    "invalid zip data"
    // determined by unknown compression method
  ];
  var err = function(ind, msg, nt) {
    var e = new Error(msg || ec[ind]);
    e.code = ind;
    if (Error.captureStackTrace)
      Error.captureStackTrace(e, err);
    if (!nt)
      throw e;
    return e;
  };
  var inflt = function(dat, st, buf, dict) {
    var sl = dat.length, dl = dict ? dict.length : 0;
    if (!sl || st.f && !st.l)
      return buf || new u8(0);
    var noBuf = !buf;
    var resize = noBuf || st.i != 2;
    var noSt = st.i;
    if (noBuf)
      buf = new u8(sl * 3);
    var cbuf = function(l2) {
      var bl = buf.length;
      if (l2 > bl) {
        var nbuf = new u8(Math.max(bl * 2, l2));
        nbuf.set(buf);
        buf = nbuf;
      }
    };
    var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
    var tbts = sl * 8;
    do {
      if (!lm) {
        final = bits(dat, pos, 1);
        var type = bits(dat, pos + 1, 3);
        pos += 3;
        if (!type) {
          var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
          if (t > sl) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + l);
          buf.set(dat.subarray(s, t), bt);
          st.b = bt += l, st.p = pos = t * 8, st.f = final;
          continue;
        } else if (type == 1)
          lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
        else if (type == 2) {
          var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
          var tl = hLit + bits(dat, pos + 5, 31) + 1;
          pos += 14;
          var ldt = new u8(tl);
          var clt = new u8(19);
          for (var i = 0; i < hcLen; ++i) {
            clt[clim[i]] = bits(dat, pos + i * 3, 7);
          }
          pos += hcLen * 3;
          var clb = max(clt), clbmsk = (1 << clb) - 1;
          var clm = hMap(clt, clb, 1);
          for (var i = 0; i < tl; ) {
            var r = clm[bits(dat, pos, clbmsk)];
            pos += r & 15;
            var s = r >> 4;
            if (s < 16) {
              ldt[i++] = s;
            } else {
              var c = 0, n = 0;
              if (s == 16)
                n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i - 1];
              else if (s == 17)
                n = 3 + bits(dat, pos, 7), pos += 3;
              else if (s == 18)
                n = 11 + bits(dat, pos, 127), pos += 7;
              while (n--)
                ldt[i++] = c;
            }
          }
          var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
          lbt = max(lt);
          dbt = max(dt);
          lm = hMap(lt, lbt, 1);
          dm = hMap(dt, dbt, 1);
        } else
          err(1);
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
      }
      if (resize)
        cbuf(bt + 131072);
      var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
      var lpos = pos;
      for (; ; lpos = pos) {
        var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
        pos += c & 15;
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (!c)
          err(2);
        if (sym < 256)
          buf[bt++] = sym;
        else if (sym == 256) {
          lpos = pos, lm = null;
          break;
        } else {
          var add = sym - 254;
          if (sym > 264) {
            var i = sym - 257, b = fleb[i];
            add = bits(dat, pos, (1 << b) - 1) + fl[i];
            pos += b;
          }
          var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
          if (!d)
            err(3);
          pos += d & 15;
          var dt = fd[dsym];
          if (dsym > 3) {
            var b = fdeb[dsym];
            dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
          }
          if (pos > tbts) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + 131072);
          var end = bt + add;
          if (bt < dt) {
            var shift = dl - dt, dend = Math.min(dt, end);
            if (shift + bt < 0)
              err(3);
            for (; bt < dend; ++bt)
              buf[bt] = dict[shift + bt];
          }
          for (; bt < end; ++bt)
            buf[bt] = buf[bt - dt];
        }
      }
      st.l = lm, st.p = lpos, st.b = bt, st.f = final;
      if (lm)
        final = 1, st.m = lbt, st.d = dm, st.n = dbt;
    } while (!final);
    return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
  };
  var wbits = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
  };
  var wbits16 = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
    d[o + 2] |= v >> 16;
  };
  var hTree = function(d, mb) {
    var t = [];
    for (var i = 0; i < d.length; ++i) {
      if (d[i])
        t.push({ s: i, f: d[i] });
    }
    var s = t.length;
    var t2 = t.slice();
    if (!s)
      return { t: et, l: 0 };
    if (s == 1) {
      var v = new u8(t[0].s + 1);
      v[t[0].s] = 1;
      return { t: v, l: 1 };
    }
    t.sort(function(a, b) {
      return a.f - b.f;
    });
    t.push({ s: -1, f: 25001 });
    var l = t[0], r = t[1], i0 = 0, i1 = 1, i2 = 2;
    t[0] = { s: -1, f: l.f + r.f, l, r };
    while (i1 != s - 1) {
      l = t[t[i0].f < t[i2].f ? i0++ : i2++];
      r = t[i0 != i1 && t[i0].f < t[i2].f ? i0++ : i2++];
      t[i1++] = { s: -1, f: l.f + r.f, l, r };
    }
    var maxSym = t2[0].s;
    for (var i = 1; i < s; ++i) {
      if (t2[i].s > maxSym)
        maxSym = t2[i].s;
    }
    var tr = new u16(maxSym + 1);
    var mbt = ln(t[i1 - 1], tr, 0);
    if (mbt > mb) {
      var i = 0, dt = 0;
      var lft = mbt - mb, cst = 1 << lft;
      t2.sort(function(a, b) {
        return tr[b.s] - tr[a.s] || a.f - b.f;
      });
      for (; i < s; ++i) {
        var i2_1 = t2[i].s;
        if (tr[i2_1] > mb) {
          dt += cst - (1 << mbt - tr[i2_1]);
          tr[i2_1] = mb;
        } else
          break;
      }
      dt >>= lft;
      while (dt > 0) {
        var i2_2 = t2[i].s;
        if (tr[i2_2] < mb)
          dt -= 1 << mb - tr[i2_2]++ - 1;
        else
          ++i;
      }
      for (; i >= 0 && dt; --i) {
        var i2_3 = t2[i].s;
        if (tr[i2_3] == mb) {
          --tr[i2_3];
          ++dt;
        }
      }
      mbt = mb;
    }
    return { t: new u8(tr), l: mbt };
  };
  var ln = function(n, l, d) {
    return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
  };
  var lc = function(c) {
    var s = c.length;
    while (s && !c[--s])
      ;
    var cl = new u16(++s);
    var cli = 0, cln = c[0], cls = 1;
    var w = function(v) {
      cl[cli++] = v;
    };
    for (var i = 1; i <= s; ++i) {
      if (c[i] == cln && i != s)
        ++cls;
      else {
        if (!cln && cls > 2) {
          for (; cls > 138; cls -= 138)
            w(32754);
          if (cls > 2) {
            w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
            cls = 0;
          }
        } else if (cls > 3) {
          w(cln), --cls;
          for (; cls > 6; cls -= 6)
            w(8304);
          if (cls > 2)
            w(cls - 3 << 5 | 8208), cls = 0;
        }
        while (cls--)
          w(cln);
        cls = 1;
        cln = c[i];
      }
    }
    return { c: cl.subarray(0, cli), n: s };
  };
  var clen = function(cf, cl) {
    var l = 0;
    for (var i = 0; i < cl.length; ++i)
      l += cf[i] * cl[i];
    return l;
  };
  var wfblk = function(out, pos, dat) {
    var s = dat.length;
    var o = shft(pos + 2);
    out[o] = s & 255;
    out[o + 1] = s >> 8;
    out[o + 2] = out[o] ^ 255;
    out[o + 3] = out[o + 1] ^ 255;
    for (var i = 0; i < s; ++i)
      out[o + i + 4] = dat[i];
    return (o + 4 + s) * 8;
  };
  var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
    wbits(out, p++, final);
    ++lf[256];
    var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
    var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
    var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
    var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
    var lcfreq = new u16(19);
    for (var i = 0; i < lclt.length; ++i)
      ++lcfreq[lclt[i] & 31];
    for (var i = 0; i < lcdt.length; ++i)
      ++lcfreq[lcdt[i] & 31];
    var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
    var nlcc = 19;
    for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
      ;
    var flen = bl + 5 << 3;
    var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
    var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
    if (bs >= 0 && flen <= ftlen && flen <= dtlen)
      return wfblk(out, p, dat.subarray(bs, bs + bl));
    var lm, ll, dm, dl;
    wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
    if (dtlen < ftlen) {
      lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
      var llm = hMap(lct, mlcb, 0);
      wbits(out, p, nlc - 257);
      wbits(out, p + 5, ndc - 1);
      wbits(out, p + 10, nlcc - 4);
      p += 14;
      for (var i = 0; i < nlcc; ++i)
        wbits(out, p + 3 * i, lct[clim[i]]);
      p += 3 * nlcc;
      var lcts = [lclt, lcdt];
      for (var it = 0; it < 2; ++it) {
        var clct = lcts[it];
        for (var i = 0; i < clct.length; ++i) {
          var len = clct[i] & 31;
          wbits(out, p, llm[len]), p += lct[len];
          if (len > 15)
            wbits(out, p, clct[i] >> 5 & 127), p += clct[i] >> 12;
        }
      }
    } else {
      lm = flm, ll = flt, dm = fdm, dl = fdt;
    }
    for (var i = 0; i < li; ++i) {
      var sym = syms[i];
      if (sym > 255) {
        var len = sym >> 18 & 31;
        wbits16(out, p, lm[len + 257]), p += ll[len + 257];
        if (len > 7)
          wbits(out, p, sym >> 23 & 31), p += fleb[len];
        var dst = sym & 31;
        wbits16(out, p, dm[dst]), p += dl[dst];
        if (dst > 3)
          wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
      } else {
        wbits16(out, p, lm[sym]), p += ll[sym];
      }
    }
    wbits16(out, p, lm[256]);
    return p + ll[256];
  };
  var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
  var et = /* @__PURE__ */ new u8(0);
  var dflt = function(dat, lvl, plvl, pre, post, st) {
    var s = st.z || dat.length;
    var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
    var w = o.subarray(pre, o.length - post);
    var lst = st.l;
    var pos = (st.r || 0) & 7;
    if (lvl) {
      if (pos)
        w[0] = st.r >> 3;
      var opt = deo[lvl - 1];
      var n = opt >> 13, c = opt & 8191;
      var msk_1 = (1 << plvl) - 1;
      var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
      var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
      var hsh = function(i2) {
        return (dat[i2] ^ dat[i2 + 1] << bs1_1 ^ dat[i2 + 2] << bs2_1) & msk_1;
      };
      var syms = new i32(25e3);
      var lf = new u16(288), df = new u16(32);
      var lc_1 = 0, eb = 0, i = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
      for (; i + 2 < s; ++i) {
        var hv = hsh(i);
        var imod = i & 32767, pimod = head[hv];
        prev[imod] = pimod;
        head[hv] = imod;
        if (wi <= i) {
          var rem = s - i;
          if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
            pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i - bs, pos);
            li = lc_1 = eb = 0, bs = i;
            for (var j = 0; j < 286; ++j)
              lf[j] = 0;
            for (var j = 0; j < 30; ++j)
              df[j] = 0;
          }
          var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
          if (rem > 2 && hv == hsh(i - dif)) {
            var maxn = Math.min(n, rem) - 1;
            var maxd = Math.min(32767, i);
            var ml = Math.min(258, rem);
            while (dif <= maxd && --ch_1 && imod != pimod) {
              if (dat[i + l] == dat[i + l - dif]) {
                var nl = 0;
                for (; nl < ml && dat[i + nl] == dat[i + nl - dif]; ++nl)
                  ;
                if (nl > l) {
                  l = nl, d = dif;
                  if (nl > maxn)
                    break;
                  var mmd = Math.min(dif, nl - 2);
                  var md = 0;
                  for (var j = 0; j < mmd; ++j) {
                    var ti = i - dif + j & 32767;
                    var pti = prev[ti];
                    var cd = ti - pti & 32767;
                    if (cd > md)
                      md = cd, pimod = ti;
                  }
                }
              }
              imod = pimod, pimod = prev[imod];
              dif += imod - pimod & 32767;
            }
          }
          if (d) {
            syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
            var lin = revfl[l] & 31, din = revfd[d] & 31;
            eb += fleb[lin] + fdeb[din];
            ++lf[257 + lin];
            ++df[din];
            wi = i + l;
            ++lc_1;
          } else {
            syms[li++] = dat[i];
            ++lf[dat[i]];
          }
        }
      }
      for (i = Math.max(i, wi); i < s; ++i) {
        syms[li++] = dat[i];
        ++lf[dat[i]];
      }
      pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i - bs, pos);
      if (!lst) {
        st.r = pos & 7 | w[pos / 8 | 0] << 3;
        pos -= 7;
        st.h = head, st.p = prev, st.i = i, st.w = wi;
      }
    } else {
      for (var i = st.w || 0; i < s + lst; i += 65535) {
        var e = i + 65535;
        if (e >= s) {
          w[pos / 8 | 0] = lst;
          e = s;
        }
        pos = wfblk(w, pos + 1, dat.subarray(i, e));
      }
      st.i = s;
    }
    return slc(o, 0, pre + shft(pos) + post);
  };
  var crct = /* @__PURE__ */ (function() {
    var t = new Int32Array(256);
    for (var i = 0; i < 256; ++i) {
      var c = i, k = 9;
      while (--k)
        c = (c & 1 && -306674912) ^ c >>> 1;
      t[i] = c;
    }
    return t;
  })();
  var crc = function() {
    var c = -1;
    return {
      p: function(d) {
        var cr = c;
        for (var i = 0; i < d.length; ++i)
          cr = crct[cr & 255 ^ d[i]] ^ cr >>> 8;
        c = cr;
      },
      d: function() {
        return ~c;
      }
    };
  };
  var dopt = function(dat, opt, pre, post, st) {
    if (!st) {
      st = { l: 1 };
      if (opt.dictionary) {
        var dict = opt.dictionary.subarray(-32768);
        var newDat = new u8(dict.length + dat.length);
        newDat.set(dict);
        newDat.set(dat, dict.length);
        dat = newDat;
        st.w = dict.length;
      }
    }
    return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
  };
  var mrg = function(a, b) {
    var o = {};
    for (var k in a)
      o[k] = a[k];
    for (var k in b)
      o[k] = b[k];
    return o;
  };
  var wcln = function(fn, fnStr, td2) {
    var dt = fn();
    var st = fn.toString();
    var ks = st.slice(st.indexOf("[") + 1, st.lastIndexOf("]")).replace(/\s+/g, "").split(",");
    for (var i = 0; i < dt.length; ++i) {
      var v = dt[i], k = ks[i];
      if (typeof v == "function") {
        fnStr += ";" + k + "=";
        var st_1 = v.toString();
        if (v.prototype) {
          if (st_1.indexOf("[native code]") != -1) {
            var spInd = st_1.indexOf(" ", 8) + 1;
            fnStr += st_1.slice(spInd, st_1.indexOf("(", spInd));
          } else {
            fnStr += st_1;
            for (var t in v.prototype)
              fnStr += ";" + k + ".prototype." + t + "=" + v.prototype[t].toString();
          }
        } else
          fnStr += st_1;
      } else
        td2[k] = v;
    }
    return fnStr;
  };
  var ch = [];
  var cbfs = function(v) {
    var tl = [];
    for (var k in v) {
      if (v[k].buffer) {
        tl.push((v[k] = new v[k].constructor(v[k])).buffer);
      }
    }
    return tl;
  };
  var wrkr = function(fns, init, id, cb) {
    if (!ch[id]) {
      var fnStr = "", td_1 = {}, m = fns.length - 1;
      for (var i = 0; i < m; ++i)
        fnStr = wcln(fns[i], fnStr, td_1);
      ch[id] = { c: wcln(fns[m], fnStr, td_1), e: td_1 };
    }
    var td2 = mrg({}, ch[id].e);
    return wk(ch[id].c + ";onmessage=function(e){for(var k in e.data)self[k]=e.data[k];onmessage=" + init.toString() + "}", id, td2, cbfs(td2), cb);
  };
  var bDflt = function() {
    return [u8, u16, i32, fleb, fdeb, clim, revfl, revfd, flm, flt, fdm, fdt, rev, deo, et, hMap, wbits, wbits16, hTree, ln, lc, clen, wfblk, wblk, shft, slc, dflt, dopt, deflateSync, pbf];
  };
  var pbf = function(msg) {
    return postMessage(msg, [msg.buffer]);
  };
  var cbify = function(dat, opts, fns, init, id, cb) {
    var w = wrkr(fns, init, id, function(err2, dat2) {
      w.terminate();
      cb(err2, dat2);
    });
    w.postMessage([dat, opts], opts.consume ? [dat.buffer] : []);
    return function() {
      w.terminate();
    };
  };
  var b2 = function(d, b) {
    return d[b] | d[b + 1] << 8;
  };
  var b4 = function(d, b) {
    return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
  };
  var b8 = function(d, b) {
    return b4(d, b) + b4(d, b + 4) * 4294967296;
  };
  var wbytes = function(d, b, v) {
    for (; v; ++b)
      d[b] = v, v >>>= 8;
  };
  var zls = function(d, dict) {
    if ((d[0] & 15) != 8 || d[0] >> 4 > 7 || (d[0] << 8 | d[1]) % 31)
      err(6, "invalid zlib data");
    if ((d[1] >> 5 & 1) == +!dict)
      err(6, "invalid zlib data: " + (d[1] & 32 ? "need" : "unexpected") + " dictionary");
    return (d[1] >> 3 & 4) + 2;
  };
  function deflate(data, opts, cb) {
    if (!cb)
      cb = opts, opts = {};
    if (typeof cb != "function")
      err(7);
    return cbify(data, opts, [
      bDflt
    ], function(ev) {
      return pbf(deflateSync(ev.data[0], ev.data[1]));
    }, 0, cb);
  }
  function deflateSync(data, opts) {
    return dopt(data, opts || {}, 0, 0);
  }
  function inflateSync(data, opts) {
    return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
  }
  function unzlibSync(data, opts) {
    return inflt(data.subarray(zls(data, opts && opts.dictionary), -4), { i: 2 }, opts && opts.out, opts && opts.dictionary);
  }
  var fltn = function(d, p, t, o) {
    for (var k in d) {
      var val = d[k], n = p + k, op = o;
      if (Array.isArray(val))
        op = mrg(o, val[1]), val = val[0];
      if (ArrayBuffer.isView(val))
        t[n] = [val, op];
      else {
        t[n += "/"] = [new u8(0), op];
        fltn(val, n, t, o);
      }
    }
  };
  var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
  var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
  var tds = 0;
  try {
    td.decode(et, { stream: true });
    tds = 1;
  } catch (e) {
  }
  var dutf8 = function(d) {
    for (var r = "", i = 0; ; ) {
      var c = d[i++];
      var eb = (c > 127) + (c > 223) + (c > 239);
      if (i + eb > d.length)
        return { s: r, r: slc(d, i - 1) };
      if (!eb)
        r += String.fromCharCode(c);
      else if (eb == 3) {
        c = ((c & 15) << 18 | (d[i++] & 63) << 12 | (d[i++] & 63) << 6 | d[i++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
      } else if (eb & 1)
        r += String.fromCharCode((c & 31) << 6 | d[i++] & 63);
      else
        r += String.fromCharCode((c & 15) << 12 | (d[i++] & 63) << 6 | d[i++] & 63);
    }
  };
  function strToU8(str, latin1) {
    if (latin1) {
      var ar_1 = new u8(str.length);
      for (var i = 0; i < str.length; ++i)
        ar_1[i] = str.charCodeAt(i);
      return ar_1;
    }
    if (te)
      return te.encode(str);
    var l = str.length;
    var ar = new u8(str.length + (str.length >> 1));
    var ai = 0;
    var w = function(v) {
      ar[ai++] = v;
    };
    for (var i = 0; i < l; ++i) {
      if (ai + 5 > ar.length) {
        var n = new u8(ai + 8 + (l - i << 1));
        n.set(ar);
        ar = n;
      }
      var c = str.charCodeAt(i);
      if (c < 128 || latin1)
        w(c);
      else if (c < 2048)
        w(192 | c >> 6), w(128 | c & 63);
      else if (c > 55295 && c < 57344)
        c = 65536 + (c & 1023 << 10) | str.charCodeAt(++i) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
      else
        w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
    }
    return slc(ar, 0, ai);
  }
  function strFromU8(dat, latin1) {
    if (latin1) {
      var r = "";
      for (var i = 0; i < dat.length; i += 16384)
        r += String.fromCharCode.apply(null, dat.subarray(i, i + 16384));
      return r;
    } else if (td) {
      return td.decode(dat);
    } else {
      var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
      if (r.length)
        err(8);
      return s;
    }
  }
  var slzh = function(d, b) {
    return b + 30 + b2(d, b + 26) + b2(d, b + 28);
  };
  var zh = function(d, b, z) {
    var fnl = b2(d, b + 28), efl = b2(d, b + 30), fn = strFromU8(d.subarray(b + 46, b + 46 + fnl), !(b2(d, b + 8) & 2048)), es = b + 46 + fnl;
    var _a2 = z64hs(d, es, efl, z, b4(d, b + 20), b4(d, b + 24), b4(d, b + 42)), sc = _a2[0], su = _a2[1], off = _a2[2];
    return [b2(d, b + 10), sc, su, fn, es + efl + b2(d, b + 32), off];
  };
  var z64hs = function(d, b, l, z, sc, su, off) {
    var nsc = sc == 4294967295, nsu = su == 4294967295, noff = off == 4294967295, e = b + l;
    var nf = nsc + nsu + noff;
    if (z && nf) {
      for (; b + 4 < e; b += 4 + b2(d, b + 2)) {
        if (b2(d, b) == 1) {
          return [
            nsc ? b8(d, b + 4 + 8 * nsu) : sc,
            nsu ? b8(d, b + 4) : su,
            noff ? b8(d, b + 4 + 8 * (nsu + nsc)) : off,
            1
          ];
        }
      }
      if (z < 2)
        err(13);
    }
    return [sc, su, off, 0];
  };
  var exfl = function(ex) {
    var le = 0;
    if (ex) {
      for (var k in ex) {
        var l = ex[k].length;
        if (l > 65535)
          err(9);
        le += l + 4;
      }
    }
    return le;
  };
  var wzh = function(d, b, f, fn, u, c, ce, co) {
    var fl2 = fn.length, ex = f.extra, col = co && co.length;
    var exl = exfl(ex);
    wbytes(d, b, ce != null ? 33639248 : 67324752), b += 4;
    if (ce != null)
      d[b++] = 20, d[b++] = f.os;
    d[b] = 20, b += 2;
    d[b++] = f.flag << 1 | (c < 0 && 8), d[b++] = u && 8;
    d[b++] = f.compression & 255, d[b++] = f.compression >> 8;
    var dt = new Date(f.mtime == null ? Date.now() : f.mtime), y = dt.getFullYear() - 1980;
    if (y < 0 || y > 119)
      err(10);
    wbytes(d, b, y << 25 | dt.getMonth() + 1 << 21 | dt.getDate() << 16 | dt.getHours() << 11 | dt.getMinutes() << 5 | dt.getSeconds() >> 1), b += 4;
    if (c != -1) {
      wbytes(d, b, f.crc);
      wbytes(d, b + 4, c < 0 ? -c - 2 : c);
      wbytes(d, b + 8, f.size);
    }
    wbytes(d, b + 12, fl2);
    wbytes(d, b + 14, exl), b += 16;
    if (ce != null) {
      wbytes(d, b, col);
      wbytes(d, b + 6, f.attrs);
      wbytes(d, b + 10, ce), b += 14;
    }
    d.set(fn, b);
    b += fl2;
    if (exl) {
      for (var k in ex) {
        var exf = ex[k], l = exf.length;
        wbytes(d, b, +k);
        wbytes(d, b + 2, l);
        d.set(exf, b + 4), b += 4 + l;
      }
    }
    if (col)
      d.set(co, b), b += col;
    return b;
  };
  var wzf = function(o, b, c, d, e) {
    wbytes(o, b, 101010256);
    wbytes(o, b + 8, c);
    wbytes(o, b + 10, c);
    wbytes(o, b + 12, d);
    wbytes(o, b + 16, e);
  };
  function zip(data, opts, cb) {
    if (!cb)
      cb = opts, opts = {};
    if (typeof cb != "function")
      err(7);
    var r = {};
    fltn(data, "", r, opts);
    var k = Object.keys(r);
    var lft = k.length, o = 0, tot = 0;
    var slft = lft, files = new Array(lft);
    var term = [];
    var tAll = function() {
      for (var i2 = 0; i2 < term.length; ++i2)
        term[i2]();
    };
    var cbd = function(a, b) {
      mt(function() {
        cb(a, b);
      });
    };
    mt(function() {
      cbd = cb;
    });
    var cbf = function() {
      var out = new u8(tot + 22), oe = o, cdl = tot - o;
      tot = 0;
      for (var i2 = 0; i2 < slft; ++i2) {
        var f = files[i2];
        try {
          var l = f.c.length;
          wzh(out, tot, f, f.f, f.u, l);
          var badd = 30 + f.f.length + exfl(f.extra);
          var loc = tot + badd;
          out.set(f.c, loc);
          wzh(out, o, f, f.f, f.u, l, tot, f.m), o += 16 + badd + (f.m ? f.m.length : 0), tot = loc + l;
        } catch (e) {
          return cbd(e, null);
        }
      }
      wzf(out, o, files.length, cdl, oe);
      cbd(null, out);
    };
    if (!lft)
      cbf();
    var _loop_1 = function(i2) {
      var fn = k[i2];
      var _a2 = r[fn], file = _a2[0], p = _a2[1];
      var c = crc(), size = file.length;
      c.p(file);
      var f = strToU8(fn), s = f.length;
      var com = p.comment, m = com && strToU8(com), ms = m && m.length;
      var exl = exfl(p.extra);
      var compression = p.level == 0 ? 0 : 8;
      var cbl = function(e, d) {
        if (e) {
          tAll();
          cbd(e, null);
        } else {
          var l = d.length;
          files[i2] = mrg(p, {
            size,
            crc: c.d(),
            c: d,
            f,
            m,
            u: s != fn.length || m && com.length != ms,
            compression
          });
          o += 30 + s + exl + l;
          tot += 76 + 2 * (s + exl) + (ms || 0) + l;
          if (!--lft)
            cbf();
        }
      };
      if (s > 65535)
        cbl(err(11, 0, 1), null);
      if (!compression)
        cbl(null, file);
      else if (size < 16e4) {
        try {
          cbl(null, deflateSync(file, p));
        } catch (e) {
          cbl(e, null);
        }
      } else
        term.push(deflate(file, p, cbl));
    };
    for (var i = 0; i < slft; ++i) {
      _loop_1(i);
    }
    return tAll;
  }
  function zipSync(data, opts) {
    if (!opts)
      opts = {};
    var r = {};
    var files = [];
    fltn(data, "", r, opts);
    var o = 0;
    var tot = 0;
    for (var fn in r) {
      var _a2 = r[fn], file = _a2[0], p = _a2[1];
      var compression = p.level == 0 ? 0 : 8;
      var f = strToU8(fn), s = f.length;
      var com = p.comment, m = com && strToU8(com), ms = m && m.length;
      var exl = exfl(p.extra);
      if (s > 65535)
        err(11);
      var d = compression ? deflateSync(file, p) : file, l = d.length;
      var c = crc();
      c.p(file);
      files.push(mrg(p, {
        size: file.length,
        crc: c.d(),
        c: d,
        f,
        m,
        u: s != fn.length || m && com.length != ms,
        o,
        compression
      }));
      o += 30 + s + exl + l;
      tot += 76 + 2 * (s + exl) + (ms || 0) + l;
    }
    var out = new u8(tot + 22), oe = o, cdl = tot - o;
    for (var i = 0; i < files.length; ++i) {
      var f = files[i];
      wzh(out, f.o, f, f.f, f.u, f.c.length);
      var badd = 30 + f.f.length + exfl(f.extra);
      out.set(f.c, f.o + badd);
      wzh(out, o, f, f.f, f.u, f.c.length, f.o, f.m), o += 16 + badd + (f.m ? f.m.length : 0);
    }
    wzf(out, o, files.length, cdl, oe);
    return out;
  }
  var mt = typeof queueMicrotask == "function" ? queueMicrotask : typeof setTimeout == "function" ? setTimeout : function(fn) {
    fn();
  };
  function unzipSync(data, opts) {
    var files = {};
    var e = data.length - 22;
    for (; b4(data, e) != 101010256; --e) {
      if (!e || data.length - e > 65558)
        err(13);
    }
    ;
    var c = b2(data, e + 8);
    if (!c)
      return {};
    var o = b4(data, e + 16);
    var z = b4(data, e - 20) == 117853008;
    if (z) {
      var ze = b4(data, e - 12);
      z = b4(data, ze) == 101075792;
      if (z) {
        c = b4(data, ze + 32);
        o = b4(data, ze + 48);
      }
    }
    var fltr = opts && opts.filter;
    for (var i = 0; i < c; ++i) {
      var _a2 = zh(data, o, z), c_2 = _a2[0], sc = _a2[1], su = _a2[2], fn = _a2[3], no = _a2[4], off = _a2[5], b = slzh(data, off);
      o = no;
      if (!fltr || fltr({
        name: fn,
        size: sc,
        originalSize: su,
        compression: c_2
      })) {
        if (!c_2)
          files[fn] = slc(data, b, b + sc);
        else if (c_2 == 8)
          files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) });
        else
          err(14, "unknown compression type " + c_2);
      }
    }
    return files;
  }

  // src/eln.mjs
  var jsonBytes = (value) => strToU8(JSON.stringify(value, null, 2));
  var hasType = (node7, type) => [node7?.["@type"]].flat().includes(type);
  var safeName = (value) => String(value || "attachment.bin").replace(/[\\/\x00-\x1f\x7f]/g, "_").slice(0, 180);
  var fileId = (value) => "./" + value.split("/").map(encodeURIComponent).join("/");
  var supported = /\.(jpe?g|png|webp|csv|pdf|txt|md|xlsx|docx|pptx|json|zip)$/i;
  function validPath(value) {
    check(typeof value === "string" && value.length <= 1e3 && !value.startsWith("/") && !value.includes("\\") && !/[\x00-\x1f\x7f]/.test(value) && !value.split("/").some((part) => part === "." || part === "..") && !/^[a-z]:/i.test(value), "ELN \u8DEF\u5F84\u65E0\u6548\u3002");
    return value;
  }
  function unpackEln(bytes) {
    check(bytes instanceof Uint8Array && bytes.length <= 128 * 1048576, "ELN \u538B\u7F29\u5305\u6700\u5927 128 MB\u3002");
    let count = 0, total = 0;
    const seen = /* @__PURE__ */ new Set();
    const files = unzipSync(bytes, { filter: (file) => {
      validPath(file.name);
      check(!seen.has(file.name), "ELN \u5305\u542B\u91CD\u590D\u8DEF\u5F84\u3002");
      seen.add(file.name);
      count++;
      total += file.originalSize;
      check(count <= 5e3 && total <= 256 * 1048576 && file.originalSize <= 32 * 1048576, "ELN \u6587\u4EF6\u6570\u91CF\u6216\u5C55\u5F00\u5927\u5C0F\u8D85\u9650\u3002");
      return !file.name.endsWith("/");
    } });
    const names = Object.keys(files), folders = new Set(names.map((name) => name.split("/")[0]));
    check(folders.size === 1 && names.every((name) => name.includes("/")), "ELN \u5FC5\u987B\u53EA\u6709\u4E00\u4E2A\u9876\u5C42\u76EE\u5F55\u3002");
    const folder = [...folders][0];
    check(files[folder + "/ro-crate-metadata.json"], "ELN \u7F3A\u5C11 ro-crate-metadata.json\u3002");
    return { folder, files };
  }
  async function encodeEln(archives, blobs, createdAt = (/* @__PURE__ */ new Date()).toISOString()) {
    check(Array.isArray(archives) && archives.length > 0 && archives.length <= 200, "\u4E00\u6B21\u5BFC\u51FA 1\u2013200 \u6761\u5B9E\u9A8C\u3002");
    const folder = "ColorLens-" + createdAt.replace(/[^0-9]/g, "").slice(0, 14), files = {}, graph = [{ "@id": "ro-crate-metadata.json", "@type": "CreativeWork", about: { "@id": "./" }, conformsTo: { "@id": "https://w3id.org/ro/crate/1.1" }, sdPublisher: { "@id": "#colorlens" } }, { "@id": "./", "@type": "Dataset", name: "\u955C\u6790\u5B9E\u9A8C\u8BB0\u5F55", description: "\u7528\u6237\u4E3B\u52A8\u5BFC\u51FA\u7684\u79C1\u4EBA\u5B9E\u9A8C\u8D44\u6599\uFF1B\u4E0D\u542B\u8D26\u53F7\u51ED\u636E\uFF0C\u4E0D\u6539\u53D8\u539F\u59CB\u8D44\u6599\u4F7F\u7528\u6743\u9650\u3002", datePublished: createdAt, license: { "@id": "#rights" }, hasPart: [] }, { "@id": "#colorlens", "@type": "Organization", name: "\u955C\u6790 ColorLens", url: "https://ly070326.cn/" }, { "@id": "#rights", "@type": "CreativeWork", name: "\u539F\u6709\u8D44\u6599\u6743\u9650\u4FDD\u6301\u4E0D\u53D8", description: "\u5BFC\u51FA\u4E0D\u6388\u4E88\u989D\u5916\u4F7F\u7528\u8BB8\u53EF\uFF1B\u8BF7\u5411\u8D44\u6599\u6743\u5229\u4EBA\u786E\u8BA4\u3002" }];
    let total = 0;
    const ids = /* @__PURE__ */ new Set();
    async function addFile(relative, bytes2, mime) {
      check(bytes2 instanceof Uint8Array, "ELN \u6587\u4EF6\u5185\u5BB9\u65E0\u6548\u3002");
      total += bytes2.length;
      check(total <= 256 * 1048576, "ELN \u5C55\u5F00\u8D85\u8FC7 256 MB\u3002");
      const id = fileId(relative);
      files[folder + "/" + relative] = bytes2;
      graph.push({ "@id": id, "@type": "File", name: relative.split("/").at(-1), encodingFormat: mime, contentSize: String(bytes2.length), sha256: await sha(bytes2) });
      return { "@id": id };
    }
    for (const archive of archives) {
      const entry = archive?.entry;
      check(entry && /^[a-f0-9]{32}$/.test(entry.id) && !ids.has(entry.id) && Array.isArray(entry.attachments), "ELN \u5B9E\u9A8C\u7F16\u53F7\u6216\u9644\u4EF6\u7ED3\u6784\u65E0\u6548\u3002");
      ids.add(entry.id);
      const relative = "experiments/" + entry.id, dataset = { "@id": fileId(relative) + "/", "@type": "Dataset", name: entry.data.title, identifier: entry.id, dateCreated: entry.created_at, dateModified: entry.updated_at, keywords: (entry.data.tags || []).join(","), text: "", hasPart: [] }, mapping = [];
      graph[1].hasPart.push({ "@id": dataset["@id"] });
      graph.push(dataset);
      if (entry.data.operator) {
        const person = "#operator-" + entry.id;
        graph.push({ "@id": person, "@type": "Person", name: entry.data.operator });
        dataset.author = { "@id": person };
      }
      for (const attachment of entry.attachments) {
        const bytes2 = blobs[attachment.sha256];
        check(bytes2 && bytes2.length === attachment.size && await sha(bytes2) === attachment.sha256, "ELN \u5BFC\u51FA\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\u3002");
        const attachmentPath = relative + "/attachments/" + attachment.id + "-" + safeName(attachment.filename);
        dataset.hasPart.push(await addFile(attachmentPath, bytes2, "application/octet-stream"));
        mapping.push({ id: attachment.id, path: attachmentPath, sha256: attachment.sha256, size: attachment.size });
      }
      dataset.text = ["title", "purpose", "materials", "procedure", "results", "discussion", "body"].map((key2) => "<section><h2>" + escapeHtml({ title: "\u6807\u9898", purpose: "\u76EE\u7684", materials: "\u6750\u6599", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA", body: "\u6B63\u6587" }[key2]) + "</h2><pre>" + escapeHtml(entry.data[key2] || "") + "</pre></section>").join("\n");
      dataset.hasPart.push(await addFile(relative + "/record.json", jsonBytes({ schema: "colorlens-eln-record-1", archive, attachments: mapping }), "application/json"));
      dataset.hasPart.push(await addFile(relative + "/index.html", strToU8('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;"><title>' + escapeHtml(entry.data.title) + "</title><body>" + dataset.text + "</body></html>"), "text/html"));
    }
    files[folder + "/ro-crate-metadata.json"] = jsonBytes({ "@context": "https://w3id.org/ro/crate/1.1/context", "@graph": graph });
    const bytes = zipSync(files, { level: 1 });
    check(bytes.length <= 128 * 1048576, "ELN \u538B\u7F29\u540E\u8D85\u8FC7 128 MB\u3002");
    return { bytes, filename: folder + ".eln" };
  }
  async function decodeEln(bytes) {
    const { folder, files } = unpackEln(bytes), metadata = JSON.parse(strFromU8(files[folder + "/ro-crate-metadata.json"]));
    check(typeof metadata["@context"] === "string" && /^https:\/\/w3id.org\/ro\/crate\/1\.[123]\/context$/.test(metadata["@context"]), "\u76EE\u524D\u4EC5\u5BFC\u5165 RO-Crate 1.1\u20131.3 \u57FA\u7840\u4E0A\u4E0B\u6587\uFF0C\u4E0D\u8054\u7F51\u5C55\u5F00\u81EA\u5B9A\u4E49 JSON-LD\u3002");
    const graph = metadata["@graph"];
    check(Array.isArray(graph) && graph.length <= 5e3, "ELN \u56FE\u7ED3\u6784\u65E0\u6548\u3002");
    const nodes = /* @__PURE__ */ new Map();
    for (const node7 of graph) {
      check(node7 && typeof node7["@id"] === "string" && !nodes.has(node7["@id"]), "ELN \u8282\u70B9\u7F16\u53F7\u7F3A\u5931\u6216\u91CD\u590D\u3002");
      nodes.set(node7["@id"], node7);
    }
    const root = nodes.get("./"), descriptor = nodes.get("ro-crate-metadata.json");
    check(hasType(root, "Dataset") && hasType(descriptor, "CreativeWork") && descriptor.about?.["@id"] === "./", "ELN \u6839\u76EE\u5F55\u6216\u5143\u6570\u636E\u63CF\u8FF0\u65E0\u6548\u3002");
    check(/^https:\/\/w3id.org\/ro\/crate\/1\.[123]$/.test(descriptor.conformsTo?.["@id"] || ""), "ELN \u7F3A\u5C11 RO-Crate \u7248\u672C\u58F0\u660E\u3002");
    const warnings = [], verified = /* @__PURE__ */ new Map();
    function relative(id) {
      check(typeof id === "string" && !/^[a-z][a-z0-9+.-]*:|^\//i.test(id), "\u4E0D\u81EA\u52A8\u4E0B\u8F7D ELN \u5916\u90E8\u8D44\u6E90\u3002");
      const stripped = id.startsWith("./") ? id.slice(2) : id;
      let decoded;
      try {
        decoded = stripped.split("/").map((part) => {
          const value = decodeURIComponent(part);
          check(!value.includes("/") && !value.includes("\\"), "ELN \u7F16\u7801\u8DEF\u5F84\u65E0\u6548\u3002");
          return value;
        }).join("/");
      } catch {
        check(false, "ELN \u7F16\u7801\u8DEF\u5F84\u65E0\u6548\u3002");
      }
      return validPath(decoded);
    }
    for (const node7 of graph.filter((node8) => hasType(node8, "File"))) {
      const pathname = relative(node7["@id"]), content = files[folder + "/" + pathname];
      check(content, "ELN \u7F3A\u5C11\u5F15\u7528\u7684\u672C\u5730\u6587\u4EF6\u3002");
      check(node7.contentSize === void 0 || String(content.length) === node7.contentSize, "ELN \u6587\u4EF6\u957F\u5EA6\u4E0D\u7B26\u3002");
      const digest = await sha(content);
      check(node7.sha256 === void 0 || typeof node7.sha256 === "string" && digest === node7.sha256.toLowerCase(), "ELN \u6587\u4EF6 SHA-256 \u4E0D\u7B26\u3002");
      if (node7.sha256 === void 0) warnings.push("\u90E8\u5206\u5916\u90E8\u6587\u4EF6\u6CA1\u6709 SHA-256\uFF0C\u53EA\u80FD\u68C0\u67E5\u5305\u7ED3\u6784\u548C\u5B9E\u9645\u5927\u5C0F\u3002");
      verified.set(node7["@id"], { pathname, content, digest, node: node7 });
    }
    if (files[folder + "/ro-crate-metadata.json.minisig"]) warnings.push("\u5305\u5185\u5B58\u5728\u7B7E\u540D\uFF0C\u672C\u7248\u4E0D\u9A8C\u8BC1 minisign\uFF0C\u4E5F\u4E0D\u58F0\u79F0\u6765\u6E90\u771F\u5B9E\u3002");
    check(Array.isArray(root.hasPart) && root.hasPart.length > 0 && root.hasPart.length <= 200, "ELN \u6839\u76EE\u5F55\u987B\u76F4\u63A5\u5217\u51FA 1\u2013200 \u4EFD\u53EF\u5BFC\u5165 Dataset\u3002");
    const sources = [], blobs = {}, seenDatasets = /* @__PURE__ */ new Set();
    for (const reference of root.hasPart) {
      let collect = function(node7) {
        check(node7 && !visited.has(node7["@id"]), "ELN \u5F15\u7528\u5FAA\u73AF\u6216\u7F3A\u5931\u8282\u70B9\u3002");
        visited.add(node7["@id"]);
        check(visited.size <= 5e3, "ELN \u5F15\u7528\u8FC7\u591A\u3002");
        for (const part of node7.hasPart || []) {
          const child = nodes.get(part["@id"]);
          check(child, "ELN \u5F15\u7528\u4E0D\u5B58\u5728\u3002");
          if (hasType(child, "File")) {
            check(verified.has(child["@id"]), "ELN \u9644\u4EF6\u672A\u6821\u9A8C\u3002");
            if (!members.some((item) => item.node["@id"] === child["@id"])) members.push(verified.get(child["@id"]));
          } else if (hasType(child, "Dataset")) collect(child);
        }
      };
      const dataset = nodes.get(reference["@id"]);
      check(hasType(dataset, "Dataset") && !seenDatasets.has(dataset["@id"]), "ELN \u53EA\u80FD\u5BFC\u5165\u6839\u76EE\u5F55\u76F4\u63A5\u5217\u51FA\u7684\u4E0D\u91CD\u590D Dataset\u3002");
      seenDatasets.add(dataset["@id"]);
      const members = [], visited = /* @__PURE__ */ new Set();
      collect(dataset);
      let native;
      for (const member of members.filter((item) => item.pathname.endsWith("/record.json"))) {
        try {
          const candidate = JSON.parse(strFromU8(member.content));
          if (candidate.schema === "colorlens-eln-record-1") native = candidate;
        } catch {
          check(false, "ELN record.json \u65E0\u6548\u3002");
        }
      }
      if (native) {
        check(native.archive?.entry?.data && Array.isArray(native.archive.entry.attachments) && Array.isArray(native.attachments), "\u955C\u6790 ELN \u539F\u751F\u8BB0\u5F55\u7ED3\u6784\u65E0\u6548\u3002");
        check(native.attachments.length === native.archive.entry.attachments.length, "ELN \u539F\u751F\u9644\u4EF6\u6E05\u5355\u4E0D\u4E00\u81F4\u3002");
        const used = /* @__PURE__ */ new Set();
        for (const attachment of native.archive.entry.attachments) {
          const mapping = native.attachments.find((item) => item.id === attachment.id);
          check(mapping && !used.has(attachment.id), "ELN \u539F\u751F\u9644\u4EF6\u6620\u5C04\u65E0\u6548\u3002");
          used.add(attachment.id);
          const file = members.find((item) => item.pathname === mapping.path);
          check(file && file.digest === attachment.sha256 && file.content.length === attachment.size && mapping.sha256 === attachment.sha256 && mapping.size === attachment.size, "ELN \u539F\u751F\u9644\u4EF6\u5B8C\u6574\u6027\u5931\u8D25\u3002");
          blobs[attachment.sha256] = file.content;
        }
        sources.push(native.archive);
      } else {
        check(typeof dataset.name === "string" && dataset.name.length <= 200 && typeof (dataset.text ?? "") === "string" && (dataset.text ?? "").length <= 1e5, "\u5916\u90E8 ELN \u540D\u79F0\u6216\u6587\u5B57\u8FC7\u957F\u3002");
        const attachments = [];
        for (const [index, member] of members.entries()) {
          check(member.content.length > 0 && member.content.length <= 20 * 1048576, "\u5916\u90E8 ELN \u9644\u4EF6\u987B\u4E3A 1 \u5B57\u8282\u81F3 20 MB\u3002");
          let content = member.content, filename = safeName(member.node.name || member.pathname.split("/").at(-1));
          if (!supported.test(filename)) {
            content = zipSync({ [filename]: content }, { level: 1 });
            filename += ".zip";
            warnings.push("\u4E0D\u652F\u6301\u76F4\u63A5\u4E0A\u4F20\u7684\u539F\u6587\u4EF6\u7C7B\u578B\u5DF2\u65E0\u635F\u5C01\u88C5\u4E3A\u5355\u6587\u4EF6 ZIP\u3002");
          }
          const digest = await sha(content), id = String(index + 1).padStart(32, "0");
          blobs[digest] = content;
          attachments.push({ id, filename, size: content.length, sha256: digest });
        }
        check(attachments.length < 100, "\u5355\u4EFD\u5916\u90E8 ELN \u9644\u4EF6\u8FC7\u591A\u3002");
        sources.push({ entry: { id: "external-" + sources.length, data: { title: dataset.name, body: dataset.text ?? "", discussion: "\u6765\u81EA\u5916\u90E8 .eln\u3002\u539F\u59CB HTML \u4EC5\u4F5C\u4E3A\u6587\u5B57\u4FDD\u7559\uFF0C\u4E0D\u6267\u884C\u811A\u672C\u3001\u4E0D\u52A0\u8F7D\u5916\u94FE\uFF1B\u5BFC\u5165\u4E0D\u662F\u53EF\u4FE1\u7B7E\u7F72\u6216\u539F\u751F\u5386\u53F2\u6062\u590D\u3002", tags: typeof dataset.keywords === "string" ? dataset.keywords.split(",").map((tag3) => tag3.trim()).filter(Boolean).slice(0, 12) : [] }, attachments, events: [], analyses: [] }, external_eln: { dataset, metadata } });
        warnings.push("\u5916\u90E8 Dataset \u6309\u57FA\u7840\u6587\u5B57\u4E0E\u672C\u5730\u6587\u4EF6\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u81EA\u5B9A\u4E49\u5B57\u6BB5\u4FDD\u5B58\u5728\u6765\u6E90 JSON\uFF0C\u4E0D\u4F2A\u88C5\u4E3A\u955C\u6790\u539F\u751F\u5386\u53F2\u3002");
      }
    }
    return { sources, blobs, warnings: [...new Set(warnings)] };
  }

  // web/archives.mjs
  async function zipFiles(files, filename, level = 1) {
    const hashes = {};
    let size = 0;
    for (const [name, bytes2] of Object.entries(files)) {
      size += bytes2.length;
      if (size > 256 * 1048576) throw new Error("\u5907\u4EFD\u5C55\u5F00\u8D85\u8FC7 256 MB\uFF0C\u8BF7\u6309\u5355\u6761\u5B9E\u9A8C\u5BFC\u51FA\u3002");
      hashes[name] = await sha(bytes2);
    }
    files["manifest.json"] = strToU8(JSON.stringify({ schema: "colorlens-cloud-1", files: hashes }));
    const bytes = await new Promise((resolve, reject) => zip(files, { level }, (error, result) => error ? reject(error) : resolve(result)));
    if (bytes.length > 128 * 1048576) throw new Error("\u5907\u4EFD\u8D85\u8FC7 128 MB\uFF0C\u8BF7\u5206\u6B21\u5BFC\u51FA\u3002");
    saveBlob(new Blob([bytes], { type: "application/zip" }), filename);
  }
  var csvCell = (value) => {
    const raw = String(value ?? "");
    const safe3 = typeof value === "string" && /^[\t\r\n ]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return `"${safe3.replaceAll('"', '""')}"`;
  };
  function tableCsv(rows2) {
    if (!rows2.length) return "";
    const keys = Object.keys(rows2[0]);
    return "\uFEFF" + [keys.map(csvCell).join(","), ...rows2.map((row) => keys.map((key2) => csvCell(typeof row[key2] === "object" ? JSON.stringify(row[key2]) : row[key2])).join(","))].join("\r\n");
  }
  async function analysisFiles(record, readAttachment = getBytes) {
    const files = { "analysis.json": strToU8(JSON.stringify(record, null, 2)) };
    if (record.analysis_type === "instrument") {
      files["input.csv"] = strToU8(record.instrument_input.csv);
      files["processed.csv"] = strToU8(tableCsv(record.result.rows));
      files["groups.csv"] = strToU8(tableCsv(record.result.groups));
      if (record.result.measurement === "qpcr" && record.instrument_input.standards_csv) files["standards.csv"] = strToU8(record.instrument_input.standards_csv);
      if (record.result.input_type === "multi_ct") {
        files["reference-config.csv"] = strToU8(record.instrument_input.reference_genes_csv);
        files["gene-ct.csv"] = strToU8(tableCsv(record.result.gene_rows));
        files["gene-summary.csv"] = strToU8(tableCsv(record.result.gene_summary));
        files["reference-summary.csv"] = strToU8(tableCsv(record.result.reference_summary));
      }
      if (record.result.measurement === "elisa") {
        files["standards.csv"] = strToU8(tableCsv(record.result.curve.points));
        files["curve.json"] = strToU8(JSON.stringify({ algorithm: record.result.algorithm, formula: record.result.formula, unit: record.result.unit, curve: record.result.curve }, null, 2));
      }
    } else {
      files["results.csv"] = strToU8(tableCsv(record.result.results));
      if (record.photo_input?.sample_setup) {
        const samples = record.photo_input.sample_setup.map((row) => ({ ...row, group: row.group ?? "" }));
        files["samples.csv"] = strToU8(tableCsv(samples));
      }
      files["matrix.csv"] = strToU8(record.result.matrix.map((row) => row.map(csvCell).join(",")).join("\r\n"));
      const original = await readAttachment(record.original_attachment_id);
      if (await sha(original) !== record.result.image.sha256) throw new Error("\u539F\u56FE\u54C8\u5E0C\u6821\u9A8C\u5931\u8D25\uFF0C\u5BFC\u51FA\u5DF2\u505C\u6B62\u3002");
      files["original." + record.result.image.filename.split(".").at(-1).toLowerCase()] = original;
      if (record.annotated_attachment_id) files["annotated.png"] = await readAttachment(record.annotated_attachment_id);
      if (record.result.comparison) {
        const comparison = record.result.comparison;
        const reference = await readAttachment(record.reference_attachment_id);
        if (await sha(reference) !== comparison.reference_image.sha256) throw new Error("\u53C2\u8003\u539F\u56FE\u54C8\u5E0C\u6821\u9A8C\u5931\u8D25\uFF0C\u5BFC\u51FA\u5DF2\u505C\u6B62\u3002");
        files["reference." + comparison.reference_image.filename.split(".").at(-1).toLowerCase()] = reference;
        files["reference-results.csv"] = strToU8(tableCsv(comparison.reference_rows));
        files["comparison.csv"] = strToU8(tableCsv(comparison.pairs));
      }
    }
    return files;
  }
  async function downloadAnalysis(id, filename = "ColorLens-analysis-" + id + ".zip") {
    const record = await request("/api/restore", { id });
    await zipFiles(await analysisFiles(record), filename);
  }
  async function downloadNotebook(id, filename, status = () => {
  }) {
    const entries = id ? [await request("/api/notebook/entry/" + id)] : (await request("/api/notebook/backup-index")).entries;
    const files = {}, archives = [];
    for (const [index, entry] of entries.entries()) {
      status(`\u6B63\u5728\u6821\u9A8C\u5E76\u5BFC\u51FA ${index + 1}/${entries.length} \u6761\u5B9E\u9A8C\u2026`);
      const archive = await request("/api/notebook/archive/" + entry.id);
      archives.push(archive);
      for (const attachment of entry.attachments) {
        if (files["blobs/" + attachment.sha256]) continue;
        const bytes = await getBytes(attachment.id);
        if (bytes.length !== attachment.size || await sha(bytes) !== attachment.sha256) throw new Error("\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\uFF1A" + attachment.filename);
        files["blobs/" + attachment.sha256] = bytes;
      }
    }
    files["archive.json"] = strToU8(JSON.stringify({ schema: "colorlens-cloud-1", created_at: (/* @__PURE__ */ new Date()).toISOString(), archives }));
    files["README.txt"] = strToU8("\u955C\u6790 V0.4 \u79C1\u6709\u5B9E\u9A8C\u5907\u4EFD\uFF1Aarchive.json \u5305\u542B\u7B14\u8BB0\u3001\u5206\u6790\u3001AI \u8349\u7A3F\u4E0E\u4FEE\u6539\u5386\u53F2\uFF1Bblobs \u5305\u542B\u539F\u4EF6\u3002\u5BFC\u5165\u65F6\u5EFA\u7ACB\u65B0\u526F\u672C\uFF0C\u539F\u5386\u53F2\u548C\u5206\u6790\u4F5C\u4E3A\u6765\u6E90\u9644\u4EF6\u4FDD\u7559\uFF0C\u4E0D\u8986\u76D6\u73B0\u6709\u8BB0\u5F55\u3002\u52FF\u516C\u5F00\u6B64 ZIP\u3002SHA-256 \u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u3002");
    await zipFiles(files, filename || "ColorLens-cloud-backup.zip");
  }
  function unpack(bytes) {
    let count = 0, total = 0;
    const files = unzipSync(bytes, { filter: (file) => {
      count++;
      total += file.originalSize;
      if (count > 5e3 || total > 256 * 1048576 || file.originalSize > 32 * 1048576 || !file.name || file.name.startsWith("/") || file.name.includes("\\") || file.name.split("/").some((part) => part === ".." || part === ".") || file.name.includes("\0")) throw new Error("\u5907\u4EFD\u6587\u4EF6\u8DEF\u5F84\u3001\u6570\u91CF\u6216\u89E3\u538B\u5927\u5C0F\u65E0\u6548\u3002");
      return true;
    } });
    return files;
  }
  async function importBackup(bytes, status = () => {
  }) {
    if (bytes.length > 128 * 1048576) throw new Error("\u8BF7\u9009\u62E9 128 MB \u4EE5\u5185\u7684\u5907\u4EFD ZIP\u3002");
    const files = unpack(bytes);
    const manifest = JSON.parse(strFromU8(files["manifest.json"] || new Uint8Array()));
    if (!manifest.files || Object.keys(manifest.files).length > 5e3) throw new Error("\u5907\u4EFD\u6821\u9A8C\u6E05\u5355\u65E0\u6548\u3002");
    for (const [name, hash2] of Object.entries(manifest.files)) if (!files[name] || await sha(files[name]) !== hash2) throw new Error("\u5907\u4EFD\u6587\u4EF6\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\uFF1A" + name);
    let sources;
    if (files["archive.json"] && manifest.files["archive.json"]) {
      const archive = JSON.parse(strFromU8(files["archive.json"]));
      if (archive.schema !== "colorlens-cloud-1" || !Array.isArray(archive.archives)) throw new Error("\u4E0D\u662F\u955C\u6790\u8054\u7F51\u7248\u5907\u4EFD\u3002");
      sources = archive.archives;
    } else if (files["notebook.json"] && manifest.files["notebook.json"]) {
      const archive = JSON.parse(strFromU8(files["notebook.json"]));
      if (archive.schema !== "colorlens-notebook-1" || !Array.isArray(archive.tables?.entries)) throw new Error("\u4E0D\u662F\u955C\u6790 V0.3 \u5907\u4EFD\u3002");
      const tables = archive.tables;
      sources = tables.entries.map((entry) => ({ entry: { ...entry, data: typeof entry.data === "string" ? JSON.parse(entry.data) : entry.data, attachments: tables.attachments.filter((item) => item.entry_id === entry.id), events: tables.events.filter((item) => item.entry_id === entry.id), analyses: tables.analyses.filter((item) => item.entry_id === entry.id) }, revisions: tables.revisions.filter((item) => item.entry_id === entry.id), source_files: Object.keys(files).filter((name) => name.startsWith("analyses/") && tables.analyses.some((item) => item.entry_id === entry.id && name.startsWith("analyses/" + item.record_id + "/"))).map((name) => ({ name, sha256: manifest.files[name] })) }));
    } else throw new Error("\u5907\u4EFD\u7F3A\u5C11\u53D7\u6821\u9A8C\u7684\u8D44\u6599\u7D22\u5F15\u3002");
    return importSources(sources, files, manifest.files, status);
  }
  async function importSources(sources, files, hashes, status) {
    if (sources.length > 200) throw new Error("\u4E00\u6B21\u6700\u591A\u5BFC\u5165 200 \u6761\u5B9E\u9A8C\uFF0C\u8BF7\u5206\u6B21\u5BFC\u51FA\u3002");
    let imported = 0;
    for (const source of sources) {
      const original = source.entry;
      if (!original?.data || !Array.isArray(original.attachments)) throw new Error("\u5907\u4EFD\u8BB0\u5F55\u7ED3\u6784\u65E0\u6548\u3002");
      const filename = "\u5BFC\u5165\u6765\u6E90-" + original.id + ".json";
      const provenance = strToU8(JSON.stringify(source, null, 2));
      if (provenance.length > 20 * 1048576) throw new Error("\u6765\u6E90\u5386\u53F2\u8D85\u8FC7\u5355\u9644\u4EF6\u4E0A\u9650\uFF0C\u8BF7\u62C6\u5206\u5907\u4EFD\u3002");
      for (const attachment of original.attachments) if (!files["blobs/" + attachment.sha256] || !hashes["blobs/" + attachment.sha256]) throw new Error("\u5907\u4EFD\u7F3A\u5931\u53D7\u6821\u9A8C\u9644\u4EF6\uFF1A" + attachment.filename);
      const sourceFiles = source.source_files || [];
      for (const file of sourceFiles) if (!file.sha256 || !hashes[file.name] || hashes[file.name] !== file.sha256 || !files[file.name]) throw new Error("\u6765\u6E90\u5206\u6790\u6587\u4EF6\u672A\u901A\u8FC7\u6E05\u5355\u6821\u9A8C\u3002");
      if (original.attachments.length + sourceFiles.length + 1 > 100) throw new Error("\u8BE5\u6761\u5BFC\u5165\u8D44\u6599\u8D85\u8FC7 100 \u4E2A\u9644\u4EF6\uFF0C\u8BF7\u62C6\u5206\u8D44\u6599\u5305\u3002");
      status(`\u6B63\u5728\u5BFC\u5165 ${imported + 1}/${sources.length}\uFF1A${original.data.title}\u3002\u5931\u8D25\u65F6\u5DF2\u5BFC\u5165\u526F\u672C\u4F1A\u4FDD\u7559\uFF0C\u8BF7\u52FF\u76F2\u76EE\u91CD\u590D\u5BFC\u5165\u3002`);
      const data = { ...original.data, status: "draft", body: "\u5BFC\u5165\u8FDB\u884C\u4E2D\uFF1B\u6765\u6E90\u8BB0\u5F55 " + original.id + "\u3002\u5B8C\u6574\u5386\u53F2\u5C06\u5728\u6765\u6E90\u9644\u4EF6\u4FDD\u7559\u3002", body_format: void 0, event_draft: "" };
      let entry = await request("/api/notebook/create", { data });
      const mapping = /* @__PURE__ */ new Map();
      for (const attachment of original.attachments) {
        const uploaded2 = await uploadFile(entry, attachment.filename, files["blobs/" + attachment.sha256]);
        entry = uploaded2.entry;
        mapping.set(attachment.id, uploaded2.file.id);
      }
      for (const file of sourceFiles) {
        const uploaded2 = await uploadFile(entry, "\u6765\u6E90\u5206\u6790-" + file.name.replaceAll("/", "-"), files[file.name]);
        entry = uploaded2.entry;
      }
      const uploaded = await uploadFile(entry, filename, provenance);
      entry = uploaded.entry;
      const body = original.data.body_format === "inline-images-v1" ? original.data.body.replace(/\[\[colorlens-image:([a-f0-9]{32})\]\]/g, (_, id) => {
        if (!mapping.has(id)) throw new Error("\u6765\u6E90\u6B63\u6587\u56FE\u7247\u7F3A\u5931\u3002");
        return `[[colorlens-image:${mapping.get(id)}]]`;
      }) : original.data.body;
      const timeline = (original.events || []).map((event) => `${event.created_at} ${event.text}`).join("\n");
      entry = await request("/api/notebook/save", { id: entry.id, revision: entry.revision, data: { ...original.data, template_binding: entry.data.template_binding, body, status: "draft", event_draft: "", discussion: (original.data.discussion || "") + (timeline ? "\n\n\u3010\u5BFC\u5165\u7684\u539F\u59CB\u8FC7\u7A0B\u65F6\u95F4\u7EBF\u3011\n" + timeline : "") } });
      imported++;
    }
    return { imported, skipped: 0 };
  }
  async function downloadEln(id, status = () => {
  }) {
    const entries = id ? [await request("/api/notebook/entry/" + id)] : (await request("/api/notebook/backup-index")).entries, archives = [], blobs = {};
    for (const [index, entry] of entries.entries()) {
      status(`\u6B63\u5728\u51C6\u5907 ELN ${index + 1}/${entries.length}\u2026`);
      const archive = await request("/api/notebook/archive/" + entry.id);
      archives.push(archive);
      for (const attachment of archive.entry.attachments) if (!blobs[attachment.sha256]) blobs[attachment.sha256] = await getBytes(attachment.id);
    }
    const output = await encodeEln(archives, blobs);
    saveBlob(new Blob([output.bytes], { type: "application/vnd.eln+zip" }), output.filename);
  }
  async function inspectEln(bytes) {
    return decodeEln(bytes);
  }
  async function importEln(inspected, status = () => {
  }) {
    const files = {}, hashes = {};
    for (const [digest, bytes] of Object.entries(inspected.blobs)) {
      files["blobs/" + digest] = bytes;
      hashes["blobs/" + digest] = digest;
    }
    return importSources(inspected.sources, files, hashes, status);
  }

  // src/roi-geometry.mjs
  var maxRegionVertices = 128;
  function validRegion(roi, width, height) {
    if (!roi || !["x", "y", "w", "h"].every((key2) => Number.isSafeInteger(roi[key2])) || roi.x < 0 || roi.y < 0 || roi.w < 1 || roi.h < 1 || roi.x + roi.w > width || roi.y + roi.h > height) return false;
    if (roi.shape === void 0 || roi.shape === "rectangle") return true;
    if (roi.shape === "circle") return roi.w === roi.h;
    if (!["polygon", "freehand"].includes(roi.shape) || !Array.isArray(roi.points) || roi.points.length < 3 || roi.points.length > maxRegionVertices) return false;
    if (!roi.points.every((point) => Array.isArray(point) && point.length === 2 && Number.isSafeInteger(point[0]) && Number.isSafeInteger(point[1]) && point[0] >= 0 && point[0] <= roi.w && point[1] >= 0 && point[1] <= roi.h)) return false;
    const [originX, originY] = roi.points[0];
    const direction = roi.points.find(([x, y]) => x !== originX || y !== originY);
    return Boolean(direction && roi.points.some(([x, y]) => (direction[0] - originX) * (y - originY) !== (direction[1] - originY) * (x - originX)));
  }
  function insetRegion({ x, y, w, h }, inset) {
    const dx = Math.floor(w * inset), dy = Math.floor(h * inset);
    return { x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy };
  }
  function traceRegion(context, roi, frame = roi) {
    context.beginPath();
    if (roi.shape === "circle") {
      context.ellipse(frame.x + frame.w / 2, frame.y + frame.h / 2, frame.w / 2, frame.h / 2, 0, 0, Math.PI * 2);
    } else if (roi.shape === "polygon" || roi.shape === "freehand") {
      for (const [x, y] of roi.points) context.lineTo(frame.x + x * frame.w / roi.w, frame.y + y * frame.h / roi.h);
      context.closePath();
    } else {
      context.rect(frame.x, frame.y, frame.w, frame.h);
    }
  }
  function horizontalCrossings(roi, frame, y) {
    if (roi.shape === "circle") {
      const vertical = (y - frame.y) * 2 / frame.h - 1;
      const radius = frame.w / 2 * Math.sqrt(Math.max(0, 1 - vertical ** 2));
      return [frame.x + frame.w / 2 - radius, frame.x + frame.w / 2 + radius];
    }
    const localY = (y - frame.y) * roi.h / frame.h;
    const intersections = [];
    let previous = roi.points.at(-1);
    for (const next of roi.points) {
      if (previous[1] > localY !== next[1] > localY) {
        const crossing = previous[0] + (next[0] - previous[0]) * (localY - previous[1]) / (next[1] - previous[1]);
        intersections.push(frame.x + crossing * frame.w / roi.w);
      }
      previous = next;
    }
    return intersections.sort((a, b) => a - b);
  }
  function containsRegionPoint(roi, x, y) {
    if (x < roi.x || y < roi.y || x > roi.x + roi.w || y > roi.y + roi.h) return false;
    if (!roi.shape || roi.shape === "rectangle") return true;
    const crossings = horizontalCrossings(roi, roi, y);
    for (let index = 0; index < crossings.length; index += 2) {
      if (x >= crossings[index] && x <= crossings[index + 1]) return true;
    }
    return false;
  }
  function regionMask(roi, frame, sampleOutline) {
    if (!roi.shape || roi.shape === "rectangle") return null;
    const mask = new Uint8Array(frame.w * frame.h);
    let count = 0;
    for (let row = 0; row < frame.h; row++) {
      const centerY = frame.y + row + 0.5;
      const outer = horizontalCrossings(roi, roi, centerY);
      const inner = sampleOutline ? horizontalCrossings(sampleOutline, sampleOutline, centerY) : horizontalCrossings(roi, frame, centerY);
      let outerIndex = 0, innerIndex = 0;
      while (outerIndex < outer.length && innerIndex < inner.length) {
        const left = Math.max(0, Math.ceil(Math.max(outer[outerIndex], inner[innerIndex]) - frame.x - 0.5));
        const outerEnd = outer[outerIndex + 1], innerEnd = inner[innerIndex + 1];
        const right = Math.min(frame.w, Math.floor(Math.min(outerEnd, innerEnd) - frame.x - 0.5) + 1);
        if (left < right) {
          for (let column = left; column < right; column++) {
            const pixel = row * frame.w + column;
            if (!mask[pixel]) {
              mask[pixel] = 1;
              count++;
            }
          }
        }
        if (outerEnd <= innerEnd) outerIndex += 2;
        if (innerEnd <= outerEnd) innerIndex += 2;
      }
    }
    return { mask, count };
  }

  // src/photo.mjs
  var round = (value, digits = 4) => Number(value.toFixed(digits));
  var radians = (value) => value * Math.PI / 180;
  var degrees = (value) => value * 180 / Math.PI;
  function deltaE(firstLab, secondLab) {
    const [lightFirst, redFirst, blueFirst] = firstLab, [lightSecond, redSecond, blueSecond] = secondLab;
    const chromaFirst = Math.hypot(redFirst, blueFirst), chromaSecond = Math.hypot(redSecond, blueSecond);
    const averageChroma = (chromaFirst + chromaSecond) / 2;
    const correction = 0.5 * (1 - Math.sqrt(averageChroma ** 7 / (averageChroma ** 7 + 25 ** 7)));
    const adjustedFirst = (1 + correction) * redFirst, adjustedSecond = (1 + correction) * redSecond;
    const magnitudeFirst = Math.hypot(adjustedFirst, blueFirst), magnitudeSecond = Math.hypot(adjustedSecond, blueSecond);
    const hue = (red, blue) => red === 0 && blue === 0 ? 0 : (degrees(Math.atan2(blue, red)) + 360) % 360;
    const hueFirst = hue(adjustedFirst, blueFirst), hueSecond = hue(adjustedSecond, blueSecond);
    let hueDifference = hueSecond - hueFirst;
    if (!magnitudeFirst || !magnitudeSecond) hueDifference = 0;
    else if (hueDifference > 180) hueDifference -= 360;
    else if (hueDifference < -180) hueDifference += 360;
    const lightDifference = lightSecond - lightFirst, chromaDifference = magnitudeSecond - magnitudeFirst;
    const hueDistance = 2 * Math.sqrt(magnitudeFirst * magnitudeSecond) * Math.sin(radians(hueDifference / 2));
    const meanLight = (lightFirst + lightSecond) / 2, meanMagnitude = (magnitudeFirst + magnitudeSecond) / 2;
    let meanHue = (hueFirst + hueSecond) / 2;
    if (!magnitudeFirst || !magnitudeSecond) meanHue = hueFirst + hueSecond;
    else if (Math.abs(hueFirst - hueSecond) > 180) meanHue += hueFirst + hueSecond < 360 ? 180 : -180;
    const weight = 1 - 0.17 * Math.cos(radians(meanHue - 30)) + 0.24 * Math.cos(radians(2 * meanHue)) + 0.32 * Math.cos(radians(3 * meanHue + 6)) - 0.2 * Math.cos(radians(4 * meanHue - 63));
    const lightScale = 1 + 0.015 * (meanLight - 50) ** 2 / Math.sqrt(20 + (meanLight - 50) ** 2);
    const chromaScale = 1 + 0.045 * meanMagnitude, hueScale = 1 + 0.015 * meanMagnitude * weight;
    const rotation = -2 * Math.sqrt(meanMagnitude ** 7 / (meanMagnitude ** 7 + 25 ** 7)) * Math.sin(radians(60 * Math.exp(-(((meanHue - 275) / 25) ** 2))));
    return Math.sqrt((lightDifference / lightScale) ** 2 + (chromaDifference / chromaScale) ** 2 + (hueDistance / hueScale) ** 2 + rotation * (chromaDifference / chromaScale) * (hueDistance / hueScale));
  }
  function rgbLab(rgb2) {
    const linear2 = rgb2.map((value) => {
      const normalized = value / 255;
      return normalized > 0.04045 ? ((normalized + 0.055) / 1.055) ** 2.4 : normalized / 12.92;
    });
    const [red, green, blue] = linear2;
    const xyz = [(0.412453 * red + 0.35758 * green + 0.180423 * blue) / 0.95047, 0.212671 * red + 0.71516 * green + 0.072169 * blue, (0.019334 * red + 0.119193 * green + 0.950227 * blue) / 1.08883].map((value) => value > 8856e-6 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
    return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
  }
  function median(values) {
    values.sort();
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  }
  function hsv(rgb2) {
    const maximum2 = Math.max(...rgb2), minimum = Math.min(...rgb2), range = maximum2 - minimum;
    let hue = 0;
    if (range) hue = maximum2 === rgb2[0] ? (rgb2[1] - rgb2[2]) / range : maximum2 === rgb2[1] ? (rgb2[2] - rgb2[0]) / range + 2 : (rgb2[0] - rgb2[1]) / range + 4;
    return [(hue * 60 % 360 + 360) % 360, maximum2 ? range / maximum2 * 100 : 0, maximum2 / 255 * 100].map((value) => round(value, 3));
  }
  var defaultPhotoParameters = Object.freeze({ inset: 0.1, min_pixels: 400, clip_warning: 0.05 });
  function analyzePixels(width, height, pixels, rois, controlId, parameters, simulated = false, metadata = {}, samplingOutlines) {
    const params = { ...defaultPhotoParameters, ...parameters };
    check(Number.isFinite(params.inset) && params.inset >= 0 && params.inset <= 0.3 && Number.isInteger(params.min_pixels) && params.min_pixels >= 25 && params.min_pixels <= 1e5 && Number.isFinite(params.clip_warning) && params.clip_warning >= 1e-3 && params.clip_warning <= 1, "\u91C7\u6837\u53C2\u6570\u65E0\u6548\u3002");
    check(Array.isArray(rois) && rois.length > 0 && rois.length <= 32 && new Set(rois.map((roi) => roi.id)).size === rois.length && rois.some((roi) => roi.id === controlId), "\u8BF7\u9009\u62E9 1\u201332 \u4E2A\u4E0D\u91CD\u590D\u533A\u57DF\u548C\u6709\u6548\u5BF9\u7167\u3002");
    let totalPixels = 0;
    for (const roi of rois) {
      check(validRegion(roi, width, height), "\u533A\u57DF\u5C3A\u5BF8\u3001\u8F6E\u5ED3\u6216\u5750\u6807\u65E0\u6548\uFF0C\u6216\u8D85\u51FA\u56FE\u50CF\u3002");
      totalPixels += roi.w * roi.h;
    }
    check(totalPixels <= 2e6, "\u6D4F\u89C8\u5668\u7248\u6BCF\u6B21\u6700\u591A\u91C7\u6837 200 \u4E07\u4E2A\u533A\u57DF\u50CF\u7D20\uFF0C\u8BF7\u7F29\u5C0F ROI\uFF1B\u4E0D\u81EA\u52A8\u964D\u91C7\u6837\u3002");
    const results = rois.map((roi, index) => {
      const outline = samplingOutlines?.[index];
      if (outline) check(validRegion(outline, width, height), "\u91C7\u6837\u8F6E\u5ED3\u8D85\u51FA\u56FE\u50CF\u3002");
      const frame = outline ?? insetRegion(roi, params.inset);
      const { x: left, y: top, w: sampleWidth, h: sampleHeight } = frame;
      const area = sampleWidth * sampleHeight;
      const selection = regionMask(roi, frame, outline);
      const mask = selection?.mask;
      const count = selection?.count ?? area;
      const result = { id: roi.id, label: roi.label, role: roi.id === controlId ? "control" : "sample", sample_bounds: [left, top, left + sampleWidth, top + sampleHeight], pixels: count, delta_e: null, status: "ok", warnings: [] };
      if (count < params.min_pixels) return { ...result, status: "invalid", warnings: ["\u6709\u6548\u50CF\u7D20\u8FC7\u5C11\uFF0C\u8BF7\u6269\u5927\u533A\u57DF\u6216\u91CD\u65B0\u62CD\u6444\u3002"], rgb: null, hsv: null, lab: null, spread: null, clipped: null, dark: null, sharpness: null };
      const rgbChannels = Array.from({ length: 3 }, () => new Float64Array(count));
      const labs = Array.from({ length: 3 }, () => new Float64Array(count));
      const gray = new Float64Array(area);
      let clipped = 0, dark = 0, white = 0;
      let sampleIndex = 0;
      for (let position = 0; position < area; position++) {
        if (mask && !mask[position]) continue;
        const pixel = ((top + Math.floor(position / sampleWidth)) * width + left + position % sampleWidth) * 4;
        check(pixels[pixel + 3] === 255, "\u533A\u57DF\u542B\u900F\u660E\u50CF\u7D20\uFF0C\u8BF7\u4F7F\u7528\u4E0D\u900F\u660E\u5B9E\u9A8C\u7167\u7247\u3002");
        const rgb3 = [pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]], lab2 = rgbLab(rgb3);
        for (let channel = 0; channel < 3; channel++) {
          rgbChannels[channel][sampleIndex] = rgb3[channel];
          labs[channel][sampleIndex] = lab2[channel];
        }
        gray[position] = (rgb3[0] + rgb3[1] + rgb3[2]) / 3;
        sampleIndex++;
        if (Math.max(...rgb3) >= 254) clipped++;
        if (Math.max(...rgb3) <= 5) dark++;
        if (Math.min(...rgb3) >= 245) white++;
      }
      const rgb2 = rgbChannels.map((channel) => median(channel));
      const lab = labs.map((channel) => median(channel.slice()));
      const distances = new Float64Array(count);
      let laplaceSum = 0, laplaceSquares = 0;
      sampleIndex = 0;
      for (let position = 0; position < area; position++) {
        if (mask && !mask[position]) continue;
        distances[sampleIndex] = Math.hypot(labs[0][sampleIndex] - lab[0], labs[1][sampleIndex] - lab[1], labs[2][sampleIndex] - lab[2]);
        sampleIndex++;
        const column = position % sampleWidth, row = Math.floor(position / sampleWidth);
        const leftPixel = column && (!mask || mask[position - 1]) ? position - 1 : position;
        const rightPixel = column < sampleWidth - 1 && (!mask || mask[position + 1]) ? position + 1 : position;
        const upperPixel = row && (!mask || mask[position - sampleWidth]) ? position - sampleWidth : position;
        const lowerPixel = row < sampleHeight - 1 && (!mask || mask[position + sampleWidth]) ? position + sampleWidth : position;
        const laplace = gray[leftPixel] + gray[rightPixel] + gray[upperPixel] + gray[lowerPixel] - 4 * gray[position];
        laplaceSum += laplace;
        laplaceSquares += laplace * laplace;
      }
      const sharpness = Math.max(0, laplaceSquares / count - (laplaceSum / count) ** 2), spread = median(distances);
      if (clipped / count >= params.clip_warning) result.warnings.push("\u5B58\u5728\u901A\u9053\u9971\u548C\uFF0C\u989C\u8272\u5DEE\u5F02\u53EF\u80FD\u88AB\u538B\u7F29\uFF1B\u6D45\u8272\u6837\u672C\u4E5F\u53EF\u80FD\u89E6\u53D1\u6B64\u63D0\u793A\u3002");
      if (dark / count > 0.1) result.warnings.push("\u6697\u90E8\u50CF\u7D20\u8F83\u591A\uFF0C\u8BF7\u68C0\u67E5\u906E\u6321\u548C\u66DD\u5149\u3002");
      if (white / count > 0.1) result.warnings.push("\u9AD8\u4EAE\u533A\u57DF\u8F83\u591A\uFF0C\u8BF7\u68C0\u67E5\u53CD\u5149\uFF1B\u672A\u81EA\u52A8\u5254\u9664\u50CF\u7D20\u3002");
      if (Math.min(sampleWidth, sampleHeight) < 20) result.warnings.push("\u91C7\u6837\u533A\u57DF\u8F83\u7A84\uFF0C\u5EFA\u8BAE\u63D0\u9AD8\u6709\u6548\u5206\u8FA8\u7387\u3002");
      if (spread > 8) result.warnings.push("\u533A\u57DF\u989C\u8272\u4E0D\u5747\u5300\uFF0C\u8BF7\u68C0\u67E5\u7BA1\u58C1\u3001\u80CC\u666F\u3001\u9634\u5F71\u6216\u53CD\u5149\u3002");
      if (sharpness < 2) result.warnings.push("\u7EB9\u7406\u8F83\u5C11\u6216\u53EF\u80FD\u5931\u7126\uFF1B\u5747\u5300\u6EB6\u6DB2\u4E5F\u4F1A\u89E6\u53D1\uFF0C\u8BF7\u4EBA\u5DE5\u590D\u6838\u3002");
      return { ...result, status: result.warnings.length ? "caution" : "ok", rgb: rgb2.map((value) => round(value, 2)), hsv: hsv(rgb2), lab: lab.map((value) => round(value, 5)), spread: round(spread), clipped: round(clipped / count, 5), dark: round(dark / count, 5), sharpness: round(sharpness, 3) };
    });
    const matrix = results.map(() => results.map(() => null)), control = results.find((row) => row.id === controlId);
    let closest = null;
    for (let firstIndex = 0; firstIndex < results.length; firstIndex++) {
      const row = results[firstIndex];
      if (!row.lab) continue;
      if (control.lab) row.delta_e = round(deltaE(row.lab, control.lab));
      for (let secondIndex = firstIndex; secondIndex < results.length; secondIndex++) {
        const other = results[secondIndex];
        if (!other.lab) continue;
        const difference = round(deltaE(row.lab, other.lab));
        matrix[firstIndex][secondIndex] = matrix[secondIndex][firstIndex] = difference;
        if (secondIndex > firstIndex && (!closest || difference < closest.delta_e)) closest = { ids: [row.id, other.id], labels: [row.label, other.label], delta_e: difference };
      }
    }
    return { analysis_type: "photo", parameters: params, rois, control_id: controlId, results, matrix, closest, simulated, image: metadata, algorithm: "browser-srgb-lab-de00-1", provenance: "\u6D4F\u89C8\u5668 sRGB Canvas \u89E3\u7801\u4E0E\u8BA1\u7B97\uFF0C\u672A\u7531\u4E91\u7AEF\u91CD\u65B0\u6D4B\u91CF\uFF1B\u542B ICC \u7684\u56FE\u50CF\u53EF\u80FD\u4E0E\u65E7 Python \u7248\u4E0D\u540C\u3002", disclaimer: "\u7167\u7247\u53EA\u652F\u6301\u540C\u56FE\u76F8\u5BF9\u989C\u8272\u6BD4\u8F83\uFF0C\u4E0D\u80FD\u66FF\u4EE3\u5438\u5149\u5EA6\uFF0C\u4E0D\u4F30\u8BA1\u6D53\u5EA6\u3001\u9176\u6D3B\u6027\u6216\u7EDF\u8BA1\u663E\u8457\u6027\uFF1B\u975E\u4E34\u5E8A\u7528\u9014\u3002", quality_method: "\u672A\u5728\u771F\u5B9E\u5B9E\u9A8C\u7167\u7247\u4E0A\u9A8C\u8BC1\u7684\u5DE5\u7A0B\u9608\u503C\uFF0C\u4E0D\u81EA\u52A8\u5254\u9664\u50CF\u7D20\u3002" };
  }

  // src/photo-comparison.mjs
  function transformPoint([a, b, c, d, e, f], [x, y]) {
    return [a * x + c * y + e, b * x + d * y + f];
  }
  function fitAffine(from, to) {
    const [origin, first2, second] = from;
    const dx = first2[0] - origin[0], dy = first2[1] - origin[1];
    const sx = second[0] - origin[0], sy = second[1] - origin[1];
    const denominator = dx * sy - dy * sx;
    const [target, targetFirst, targetSecond] = to;
    const columnX = targetFirst.map((coordinate, index) => coordinate - target[index]);
    const columnY = targetSecond.map((coordinate, index) => coordinate - target[index]);
    const [a, b] = columnX.map((coordinate, index) => (coordinate * sy - columnY[index] * dy) / denominator);
    const [c, d] = columnY.map((coordinate, index) => (coordinate * dx - columnX[index] * sx) / denominator);
    return [a, b, c, d, target[0] - a * origin[0] - c * origin[1], target[1] - b * origin[0] - d * origin[1]];
  }
  function knownImage(image) {
    return image && Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) && image.width > 0 && image.height > 0 && image.width * image.height <= 32e6;
  }
  function validAnchors(points, image) {
    if (!points.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isSafeInteger) && point[0] >= 0 && point[0] < image.width && point[1] >= 0 && point[1] < image.height)) return false;
    const normalized = points.map(([x, y]) => [x / image.width, y / image.height]);
    const [origin, first2, second] = normalized;
    const area = (first2[0] - origin[0]) * (second[1] - origin[1]) - (first2[1] - origin[1]) * (second[0] - origin[0]);
    return Math.abs(area) >= 0.02 && normalized.every(([x, y], index) => normalized.slice(index + 1).every(([otherX, otherY]) => Math.hypot(x - otherX, y - otherY) >= 0.035));
  }
  function fitPhotoRegistration(anchors, primaryImage, referenceImage) {
    const pending = { valid: false, reason: "\u5728\u4E24\u5F20\u56FE\u4E0A\u6807\u51FA 4 \u5BF9\u5BF9\u5E94\u70B9\u3002" };
    if (!knownImage(primaryImage) || !knownImage(referenceImage) || !Array.isArray(anchors) || anchors.length !== 4) return pending;
    const primary = anchors.map((pair) => pair?.primary), reference = anchors.map((pair) => pair?.reference);
    if (!validAnchors(primary, primaryImage) || !validAnchors(reference, referenceImage)) {
      return { valid: false, reason: "\u5BF9\u5E94\u70B9\u592A\u96C6\u4E2D\u6216\u524D\u4E09\u70B9\u63A5\u8FD1\u5171\u7EBF\u3002\u8BF7\u9009\u5206\u5E03\u66F4\u5E7F\u7684\u70B9\u3002" };
    }
    const forward = fitAffine(primary, reference), reverse = fitAffine(reference, primary);
    const [rx, ry] = transformPoint(forward, primary[3]);
    const [px, py] = transformPoint(reverse, reference[3]);
    const referenceError = Math.hypot(rx - reference[3][0], ry - reference[3][1]);
    const primaryError = Math.hypot(px - primary[3][0], py - primary[3][1]);
    const limit2 = (image) => Math.max(3, Math.min(10, Math.hypot(image.width, image.height) * 0.01));
    const valid2 = referenceError <= limit2(referenceImage) && primaryError <= limit2(primaryImage);
    return {
      valid: valid2,
      forward,
      reverse,
      primaryError,
      referenceError,
      reason: valid2 ? "\u914D\u51C6\u6821\u9A8C\u901A\u8FC7" : "\u7B2C 4 \u5BF9\u70B9\u7684\u6821\u9A8C\u8BEF\u5DEE\u504F\u5927\u3002\u8BF7\u91CD\u65B0\u6807\u8BB0\u5BF9\u5E94\u70B9\u3002"
    };
  }
  function outlinePoints(roi) {
    if (roi.shape === "circle") {
      return Array.from({ length: 64 }, (_, index) => {
        const angle = index * Math.PI / 32;
        return [roi.w / 2 * (1 + Math.cos(angle)), roi.h / 2 * (1 + Math.sin(angle))];
      });
    }
    if (roi.shape === "polygon" || roi.shape === "freehand") return roi.points;
    return [[0, 0], [roi.w, 0], [roi.w, roi.h], [0, roi.h]];
  }
  function projectPhotoRegion(roi, forward, referenceImage, inset = 0) {
    const frame = insetRegion(roi, inset);
    const outline = outlinePoints(roi).map(([x2, y2]) => transformPoint(forward, [
      frame.x + x2 * frame.w / roi.w,
      frame.y + y2 * frame.h / roi.h
    ]));
    if (outline.some(([x2, y2]) => x2 < -1e-6 || y2 < -1e-6 || x2 > referenceImage.width + 1e-6 || y2 > referenceImage.height + 1e-6)) return null;
    const points = outline.map(([x2, y2]) => [Math.round(x2), Math.round(y2)]);
    const xs = points.map((point) => point[0]), ys = points.map((point) => point[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    const mapped = { ...roi, shape: "polygon", x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, points: points.map(([px, py]) => [px - x, py - y]) };
    return validRegion(mapped, referenceImage.width, referenceImage.height) ? mapped : null;
  }
  function comparePhotoRegions(result, reference, anchors) {
    const registration = fitPhotoRegistration(anchors, result.image, reference.image);
    check(registration.valid, registration.reason);
    const mapped = result.rois.map((roi) => {
      const region = projectPhotoRegion(roi, registration.forward, reference.image);
      check(region, `\u300C${roi.label || roi.id}\u300D\u5728\u53C2\u8003\u56FE\u4E2D\u7684\u6620\u5C04\u8D85\u51FA\u56FE\u50CF\u6216\u533A\u57DF\u8FC7\u5C0F\uFF0C\u8BF7\u8C03\u6574\u9009\u533A\u3002`);
      return region;
    });
    const samplingOutlines = result.rois.map((roi) => {
      const outline = projectPhotoRegion(roi, registration.forward, reference.image, result.parameters.inset);
      check(outline, `\u300C${roi.label || roi.id}\u300D\u5728\u53C2\u8003\u56FE\u7684\u6709\u6548\u91C7\u6837\u8F6E\u5ED3\u8FC7\u5C0F\uFF0C\u8BF7\u6269\u5927\u533A\u57DF\u6216\u8C03\u6574\u5185\u7F29\u3002`);
      return outline;
    });
    const sampled = analyzePixels(
      reference.image.width,
      reference.image.height,
      reference.pixels,
      mapped,
      result.control_id,
      result.parameters,
      reference.simulated,
      reference.image,
      samplingOutlines
    );
    const pairs = result.results.map((row, index) => {
      const against = sampled.results[index];
      return { id: row.id, delta_e: row.lab && against.lab ? Number(deltaE(row.lab, against.lab).toFixed(4)) : null };
    });
    return {
      ...result,
      simulated: result.simulated || reference.simulated,
      disclaimer: "\u7ED3\u679C\u63CF\u8FF0\u4E24\u5F20\u539F\u56FE\u4E2D\u5BF9\u5E94\u533A\u57DF\u7684\u76F8\u5BF9\u989C\u8272\u5DEE\u5F02\u3002\u62CD\u6444\u6761\u4EF6\u3001\u767D\u5E73\u8861\u548C\u914D\u51C6\u8BEF\u5DEE\u4F1A\u5F71\u54CD\u8BFB\u6570\u3002\u5438\u5149\u5EA6\u3001\u6D53\u5EA6\u548C\u9176\u6D3B\u6027\u987B\u901A\u8FC7\u76F8\u5E94\u4EEA\u5668\u6D4B\u91CF\u3002\u975E\u4E34\u5E8A\u7528\u9014\u3002",
      comparison: {
        method: "affine-4-anchor",
        primary_simulated: result.simulated,
        reference_simulated: reference.simulated,
        reference_image: reference.image,
        anchors,
        primary_error: registration.primaryError,
        reference_error: registration.referenceError,
        reference_rois: mapped,
        reference_sample_rois: samplingOutlines,
        reference_rows: sampled.results,
        pairs
      }
    };
  }

  // src/photo-compute.mjs
  function measurePhoto({ primary, reference, rois, controlId, parameters, anchors }) {
    const { image, pixels, simulated } = primary;
    const result = analyzePixels(image.width, image.height, pixels, rois, controlId, parameters, simulated, image);
    return reference ? comparePhotoRegions(result, reference, anchors) : result;
  }

  // src/image-format.mjs
  var pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  var tag = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  function inspectImageFormat(bytes) {
    const view2 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let hasIcc = false, declaredSrgb = false, animated = false;
    if (pngSignature.every((byte, index) => bytes[index] === byte)) {
      for (let offset = 8; offset + 12 <= bytes.length; ) {
        const size = view2.getUint32(offset);
        const type = tag(bytes, offset + 4, 4);
        const end = offset + 12 + size;
        if (end > bytes.length) break;
        if (type === "iCCP" && size > 2) hasIcc = true;
        if (type === "sRGB" && size === 1 && bytes[offset + 8] <= 3) declaredSrgb = true;
        if (type === "acTL" && size === 8) animated = true;
        if (type === "IEND") break;
        offset = end;
      }
      return { mime: "image/png", hasIcc, declaredSrgb, animated };
    }
    if (bytes[0] === 255 && bytes[1] === 216) {
      for (let offset = 2; offset + 3 < bytes.length && bytes[offset] === 255; ) {
        while (bytes[offset] === 255) offset++;
        const marker = bytes[offset++];
        if (marker === 218 || marker === 217 || offset + 2 > bytes.length) break;
        if (marker === 1 || marker >= 208 && marker <= 215) continue;
        const size = view2.getUint16(offset);
        if (size < 2 || offset + size > bytes.length) break;
        if (marker === 226 && size >= 17 && tag(bytes, offset + 2, 12) === "ICC_PROFILE\0") {
          const sequence = bytes[offset + 14], total = bytes[offset + 15];
          if (sequence > 0 && sequence <= total) hasIcc = true;
        }
        offset += size;
      }
      return { mime: "image/jpeg", hasIcc, declaredSrgb, animated };
    }
    if (bytes.length >= 12 && tag(bytes, 0, 4) === "RIFF" && tag(bytes, 8, 4) === "WEBP") {
      const end = Math.min(bytes.length, 8 + view2.getUint32(4, true));
      for (let offset = 12; offset + 8 <= end; ) {
        const type = tag(bytes, offset, 4), size = view2.getUint32(offset + 4, true);
        const next = offset + 8 + size;
        if (next > end) break;
        if (type === "ICCP" && size > 0) hasIcc = true;
        if (type === "ANIM" || type === "ANMF" || type === "VP8X" && size === 10 && Boolean(bytes[offset + 8] & 2)) animated = true;
        offset = next + size % 2;
      }
      return { mime: "image/webp", hasIcc, declaredSrgb, animated };
    }
    return null;
  }

  // src/color-profile.mjs
  var limit = 1024 * 1024;
  var tag2 = (b, i, n = 4) => String.fromCharCode(...b.subarray(i, i + n));
  var view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  function valid(ok) {
    if (!ok) throw new Error("\u989C\u8272\u914D\u7F6E\u7ED3\u6784\u5F02\u5E38");
  }
  function joined(parts) {
    const result = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let i = 0;
    for (const part of parts) {
      result.set(part, i);
      i += part.length;
    }
    return result;
  }
  function crc2(bytes) {
    let c = -1;
    for (const b of bytes) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 3988292384 : 0);
    }
    return ~c >>> 0;
  }
  function inflateProfile(data) {
    const end = data.indexOf(0);
    valid(end >= 1 && end <= 79 && data[end + 1] === 0 && data.length <= limit && data.length > end + 8);
    const raw = unzlibSync(data.subarray(end + 2), { out: new Uint8Array(limit + 1) });
    valid(raw.length <= limit);
    let a = 1, b = 0;
    for (const x of raw) {
      a = (a + x) % 65521;
      b = (b + a) % 65521;
    }
    valid((b << 16 | a) >>> 0 === view(data).getUint32(data.length - 4));
    return raw;
  }
  function png(bytes, omit) {
    const dv = view(bytes);
    let profile, declared = false, auxiliary = false, seenPixels = false;
    for (let i = 8; i + 12 <= bytes.length; ) {
      const n = dv.getUint32(i), key2 = tag2(bytes, i + 4), end = i + 12 + n;
      valid(end <= bytes.length);
      if (key2 === "IDAT" || key2 === "PLTE") seenPixels = true;
      if (key2 === "cICP") throw new Error("\u5C1A\u4E0D\u652F\u6301 cICP \u8F6C\u6362");
      if (["iCCP", "sRGB", "gAMA", "cHRM"].includes(key2)) {
        valid(n <= limit && !seenPixels && crc2(bytes.subarray(i + 4, end - 4)) === dv.getUint32(end - 4));
        if (key2 === "iCCP") {
          valid(!profile && !declared && [2, 3, 6].includes(bytes[25]) && bytes[24] <= 8);
          profile = inflateProfile(bytes.subarray(i + 8, end - 4));
        } else if (key2 === "sRGB") {
          valid(!declared && !profile && n === 1 && bytes[i + 8] < 4);
          declared = true;
        } else auxiliary = true;
        omit(i, end);
      }
      if (key2 === "IEND") break;
      i = end;
    }
    valid(profile || declared || !auxiliary);
    return { profile, declared };
  }
  function jpeg(bytes, omit) {
    const dv = view(bytes), parts = /* @__PURE__ */ new Map();
    let count = 0, total = 0, components;
    for (let i = 2; i + 3 < bytes.length && bytes[i] === 255; ) {
      const from = i;
      while (bytes[i] === 255) i++;
      const marker = bytes[i++];
      if (marker === 218 || marker === 217) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      const n = dv.getUint16(i), end = i + n;
      valid(n >= 2 && end <= bytes.length);
      if ([192, 193, 194].includes(marker)) components = bytes[i + 7];
      if (marker === 226 && tag2(bytes, i + 2, 12) === "ICC_PROFILE\0") {
        const index = bytes[i + 14], size = bytes[i + 15];
        total += n - 16;
        valid(n > 16 && total <= limit && index > 0 && index <= size && (!count || count === size) && !parts.has(index));
        count = size;
        parts.set(index, bytes.subarray(i + 16, end));
        omit(from, end);
      }
      i = end;
    }
    valid(count === parts.size && (!count || components === 3));
    return { profile: count ? joined(Array.from({ length: count }, (_, i) => parts.get(i + 1))) : null };
  }
  function webp(bytes, omit) {
    const dv = view(bytes), length = dv.getUint32(4, true) + 8;
    valid(length === bytes.length);
    let profile, flag = false, seenPixels = false;
    for (let i = 12; i + 8 <= length; ) {
      const key2 = tag2(bytes, i), size = dv.getUint32(i + 4, true), end = i + 8 + size;
      valid(end + size % 2 <= length);
      if (key2 === "VP8X") {
        valid(i === 12 && size === 10);
        flag = !!(bytes[i + 8] & 32);
      }
      if (key2 === "VP8 " || key2 === "VP8L") seenPixels = true;
      if (key2 === "ICCP") {
        valid(flag && !profile && !seenPixels && size <= limit);
        profile = bytes.subarray(i + 8, end);
        omit(i, end + size % 2);
      }
      i = end + size % 2;
    }
    valid(flag === !!profile);
    return { profile };
  }
  var uncertain = () => ({ status: "color-unverified", working_space: "sRGB", verified: false, label: "\u989C\u8272\u914D\u7F6E\u672A\u6838\u5B9E \xB7 \u6D4F\u89C8\u5668 sRGB \xB7 \u4EC5\u5B9A\u6027\u590D\u6838" });
  function planDecode(bytes, format3) {
    const chunks = [];
    let pos = 0;
    const omit = (start, end) => {
      chunks.push(bytes.subarray(pos, start));
      pos = end;
    };
    try {
      const reader = { "image/png": png, "image/jpeg": jpeg, "image/webp": webp }[format3.mime];
      const { profile, declared } = reader(bytes, omit);
      if (!profile) {
        valid(!format3.hasIcc);
        return { bytes, color: declared ? { status: "srgb-declared", working_space: "sRGB", verified: true, label: "\u6E90\u6587\u4EF6\u58F0\u660E sRGB" } : { status: "srgb-assumed", working_space: "sRGB", verified: false, label: "\u672A\u5D4C\u5165 ICC \xB7 \u5047\u5B9A sRGB \xB7 \u4EC5\u5B9A\u6027\u590D\u6838" } };
      }
      valid(profile.length >= 132 && profile.length <= limit && view(profile).getUint32(0) === profile.length && tag2(profile, 36) === "acsp" && tag2(profile, 16) === "RGB ");
      chunks.push(bytes.subarray(pos));
      const raw = joined(chunks);
      if (format3.mime === "image/webp") {
        view(raw).setUint32(4, raw.length - 8, true);
        raw[20] &= ~32;
      }
      return { bytes: raw, profile: profile.slice() };
    } catch {
      return { bytes, color: uncertain() };
    }
  }

  // src/photo-samples.mjs
  function photoSampleSelection(setup, rois, controlId, image) {
    check(Number.isSafeInteger(image?.width) && Number.isSafeInteger(image?.height) && image.width > 0 && image.height > 0 && image.width * image.height <= 32e6, "\u539F\u56FE\u5C3A\u5BF8\u65E0\u6548\u3002");
    check(Array.isArray(rois) && rois.length > 0 && rois.length <= 32, "\u8BF7\u4FDD\u7559 1\u201332 \u4E2A\u6D4B\u91CF\u533A\u57DF\u3002");
    const allowed = /* @__PURE__ */ new Set();
    for (const roi of rois) {
      check(typeof roi?.id === "string" && roi.id.length > 0 && roi.id.length <= 64 && !allowed.has(roi.id) && validRegion(roi, image?.width, image?.height), "\u9009\u533A\u7F16\u53F7\u6216\u539F\u56FE\u5750\u6807\u65E0\u6548\u3002");
      allowed.add(roi.id);
    }
    check(Array.isArray(setup) && setup.length > 0 && setup.length <= 32, "\u8BF7\u4FDD\u7559 1\u201332 \u4E2A\u6837\u672C\u3002");
    const sampleIds = /* @__PURE__ */ new Set(), assigned = /* @__PURE__ */ new Set(), measured = /* @__PURE__ */ new Set();
    const samples = setup.map((sample) => {
      check(/^S[1-9]\d{0,5}$/.test(sample?.id) && !sampleIds.has(sample.id) && typeof sample.name === "string" && typeof sample.notes === "string" && typeof sample.included === "boolean" && Array.isArray(sample.roi_ids) && sample.roi_ids.length <= 32, "\u6837\u672C\u7F16\u53F7\u6216\u8D44\u6599\u65E0\u6548\u3002");
      sampleIds.add(sample.id);
      const name = text(sample.name.trim(), 80, "\u6837\u672C\u540D\u79F0", true);
      const notes = text(sample.notes.trim(), 500, "\u6837\u672C\u5907\u6CE8");
      for (const id of sample.roi_ids) {
        check(allowed.has(id) && !assigned.has(id), "\u9009\u533A\u5FC5\u987B\u5173\u8054\u5230\u4E00\u4E2A\u73B0\u5B58\u6837\u672C\u3002");
        assigned.add(id);
        if (sample.included) measured.add(id);
      }
      const group = sample.group == null ? "" : text(sample.group, 48, "\u6837\u672C\u5206\u7EC4").trim();
      return { id: sample.id, name, notes, ...group ? { group } : {}, included: sample.included, roi_ids: [...sample.roi_ids] };
    });
    check(assigned.size === rois.length, "\u8BF7\u4E3A\u6BCF\u4E2A\u9009\u533A\u6307\u5B9A\u6240\u5C5E\u6837\u672C\u3002");
    check(measured.size > 0, "\u81F3\u5C11\u542F\u7528\u4E00\u4E2A\u5E26\u9009\u533A\u7684\u6837\u672C\u540E\u624D\u80FD\u5206\u6790\u3002");
    check(measured.has(controlId), "\u8BF7\u5728\u53C2\u4E0E\u6D4B\u91CF\u7684\u6837\u672C\u4E2D\u8BBE\u5B9A\u5BF9\u7167\u533A\u57DF\u3002");
    return { samples, measuredRois: rois.filter((roi) => measured.has(roi.id)) };
  }

  // src/instrument.mjs
  function parseCsv(raw, requiredColumns = ["sample_id", "role", "od"], delimiter = ",") {
    check(typeof raw === "string" && raw.trim() && new TextEncoder().encode(raw).length <= 2e6, "\u8BF7\u63D0\u4F9B 2 MB \u4EE5\u5185\u7684 CSV\u3002");
    const records = [];
    let row = [], field2 = "", quoted2 = false, closed = false;
    const source = raw.replace(/^\uFEFF/, "");
    for (let index = 0; index < source.length; index++) {
      const character = source[index];
      if (quoted2) {
        if (character === '"' && source[index + 1] === '"') {
          field2 += '"';
          index++;
        } else if (character === '"') {
          quoted2 = false;
          closed = true;
        } else field2 += character;
      } else if (character === '"') {
        check(!field2 && !closed, "CSV \u5F15\u53F7\u4F4D\u7F6E\u9519\u8BEF\u3002");
        quoted2 = true;
      } else if (character === delimiter || character === "\n" || character === "\r") {
        row.push(field2);
        field2 = "";
        closed = false;
        if (character !== delimiter) {
          if (character === "\r" && source[index + 1] === "\n") index++;
          if (row.some((value) => value.trim())) records.push(row);
          row = [];
        }
      } else {
        check(!closed, "CSV \u5F15\u53F7\u540E\u6709\u591A\u4F59\u5B57\u7B26\u3002");
        field2 += character;
      }
      check(records.length <= 2049, "\u6700\u591A\u652F\u6301 2048 \u6761\u8BFB\u6570\u3002");
    }
    check(!quoted2, "CSV \u5F15\u53F7\u672A\u95ED\u5408\u3002");
    row.push(field2);
    if (row.some((value) => value.trim())) records.push(row);
    const header = records.shift() || [];
    check(requiredColumns.every((key2) => header.includes(key2)) && new Set(header).size === header.length, "CSV \u81F3\u5C11\u9700\u8981 " + requiredColumns.join("\u3001") + " \u5217\uFF0C\u5217\u540D\u4E0D\u80FD\u91CD\u590D\u3002");
    check(records.length > 0 && records.length <= 2048, "\u8BFB\u6570\u6761\u6570\u9700\u4E3A 1\u20132048\u3002");
    return records.map((record, index) => {
      check(record.length === header.length, `CSV \u7B2C ${index + 2} \u884C\u5217\u6570\u4E0D\u5339\u914D\u3002`);
      return Object.fromEntries(header.map((key2, position) => [key2, record[position]]));
    });
  }

  // web/motion.mjs
  var systemPreference = matchMedia("(prefers-reduced-motion: reduce)");
  var storageKey = "colorlens.motion";
  var decorationKey = "colorlens.motion.decoration";
  var reduced = false;
  var decorative = true;
  var introPlayed = false;
  var cardObservers = /* @__PURE__ */ new WeakMap();
  try {
    reduced = localStorage.getItem(storageKey) === "reduced";
    decorative = localStorage.getItem(decorationKey) !== "off";
  } catch {
  }
  function renderButton(button5) {
    const enabled = !reduced && !systemPreference.matches;
    button5.setAttribute("aria-pressed", String(enabled));
    button5.disabled = systemPreference.matches;
    button5.title = systemPreference.matches ? "\u5DF2\u8DDF\u968F\u7CFB\u7EDF\u51CF\u5C11\u52A8\u6001\u6548\u679C" : enabled ? "\u5173\u95ED\u754C\u9762\u52A8\u6548" : "\u5F00\u542F\u754C\u9762\u52A8\u6548";
    button5.querySelector("span").textContent = enabled ? "\u52A8\u6548\u5DF2\u5F00" : "\u52A8\u6548\u5DF2\u5173";
  }
  function applyPreference() {
    const minimal = reduced || systemPreference.matches;
    document.documentElement.dataset.motion = minimal ? "reduced" : "full";
    document.documentElement.dataset.motionDecoration = decorative && !minimal ? "on" : "off";
    document.querySelectorAll("[data-motion-toggle]").forEach(renderButton);
    if (settings) {
      settings.preference.value = reduced ? "reduced" : "system";
      settings.decoration.checked = decorative;
      settings.status.textContent = minimal ? "\u5F53\u524D\u5DF2\u51CF\u5C11\u52A8\u6548\uFF0C\u64CD\u4F5C\u72B6\u6001\u4ECD\u4F1A\u663E\u793A\u3002" : decorative ? "\u88C5\u9970\u52A8\u753B\u4E0E\u64CD\u4F5C\u53CD\u9988\u5747\u5DF2\u542F\u7528\u3002" : "\u4EC5\u663E\u793A\u64CD\u4F5C\u53CD\u9988\u52A8\u753B\u3002";
    }
  }
  var settings;
  function setReduced(value) {
    reduced = value;
    try {
      localStorage.setItem(storageKey, reduced ? "reduced" : "system");
    } catch {
    }
    applyPreference();
  }
  function mountMotionSettings() {
    const preference = document.getElementById("motion-preference");
    const decoration = document.getElementById("motion-decoration");
    settings = { preference, decoration, status: document.getElementById("motion-status") };
    preference.addEventListener("change", () => setReduced(preference.value === "reduced"));
    decoration.addEventListener("change", () => {
      decorative = decoration.checked;
      try {
        localStorage.setItem(decorationKey, decorative ? "on" : "off");
      } catch {
      }
      applyPreference();
    });
    applyPreference();
  }
  function motionButton() {
    const button5 = document.createElement("button");
    button5.type = "button";
    button5.className = "motion-toggle";
    button5.dataset.motionToggle = "";
    button5.setAttribute("aria-label", "\u754C\u9762\u52A8\u6548");
    button5.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 14h4l3-8 4 13 3-10 2 5h4"/></svg><span></span>';
    renderButton(button5);
    button5.addEventListener("click", () => setReduced(!reduced));
    return button5;
  }
  systemPreference.addEventListener("change", applyPreference);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) reduced = event.newValue === "reduced";
    else if (event.key !== decorationKey) return;
    if (event.key === decorationKey || event.key === null) decorative = event.newValue !== "off";
    applyPreference();
  });
  applyPreference();
  function updateVisibility() {
    document.documentElement.dataset.motionVisible = String(!document.hidden);
  }
  document.addEventListener("visibilitychange", updateVisibility);
  updateVisibility();
  function playBrandIntro() {
    if (introPlayed || document.hidden || document.documentElement.dataset.motionDecoration !== "on") return;
    introPlayed = true;
    const intro = document.createElement("div");
    intro.className = "colorlens-intro";
    intro.setAttribute("aria-hidden", "true");
    intro.innerHTML = '<span class="colorlens-intro-optic"><span class="colorlens-intro-points"></span><img src="/favicon.svg" alt=""></span>';
    const listeners = new AbortController();
    const finish = () => {
      clearTimeout(timeout);
      listeners.abort();
      intro.remove();
    };
    const timeout = setTimeout(finish, 900);
    for (const type of ["pointerdown", "keydown", "scroll"]) {
      document.addEventListener(type, finish, { capture: true, passive: true, signal: listeners.signal });
    }
    intro.addEventListener("animationend", (event) => {
      if (event.target === intro) finish();
    });
    document.body.append(intro);
  }
  function revealCards(container, selector) {
    cardObservers.get(container)?.disconnect();
    if (document.documentElement.dataset.motion !== "full" || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver((entries) => {
      let index = 0;
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        if (document.hidden || document.documentElement.dataset.motion !== "full") continue;
        target.style.setProperty("--card-entry-delay", Math.min(index++, 3) * 35 + "ms");
        target.classList.add("card-entering");
        setTimeout(() => target.classList.remove("card-entering"), 400);
      }
    });
    cardObservers.set(container, observer);
    container.querySelectorAll(selector).forEach((card) => observer.observe(card));
  }

  // web/design-story.mjs
  var chapters = [
    { key: "observe", label: "\u89C2\u5BDF", title: "\u89C2\u5BDF\u53CD\u5E94\u5B54\u7684\u663E\u8272\u53D8\u5316", caption: "\u53CD\u5E94\u5B54\u793A\u610F", text: "\u7528\u773C\u955C\u8BB0\u5F55\u5B9E\u9A8C\u73B0\u573A\uFF0C\u6838\u5BF9\u7167\u7247\u540E\u63D2\u5165\u5B9E\u9A8C\u6B63\u6587\u3002" },
    { key: "record", label: "\u8BB0\u5F55", title: "\u628A\u7167\u7247\u5199\u8FDB\u5B9E\u9A8C\u8BB0\u5F55", caption: "\u56FE\u6587\u8BB0\u5F55\u793A\u4F8B", text: "\u5728\u6587\u5B57\u4E4B\u95F4\u63D2\u5165\u539F\u56FE\uFF0C\u7528\u65F6\u95F4\u7EBF\u8BB0\u4E0B\u64CD\u4F5C\u548C\u89C2\u5BDF\u3002" },
    { key: "analyze", label: "\u5206\u6790", title: "\u5BF9\u7167\u6837\u672C\uFF0C\u6BD4\u8F83\u989C\u8272", caption: "\u533A\u57DF\u9009\u62E9\u793A\u610F", text: "\u6846\u9009\u7167\u7247\u4E2D\u7684\u6837\u672C\u533A\u57DF\u6BD4\u8F83\u8272\u5DEE\uFF0C\u4E5F\u53EF\u53E6\u884C\u5F55\u5165\u4EEA\u5668\u8BFB\u6570\u3002" }
  ];
  function mountAuthStory(gate, wordmark) {
    const header = document.createElement("header");
    header.className = "auth-header";
    header.append(wordmark);
    const descriptor = document.createElement("span");
    descriptor.className = "auth-platform-name";
    descriptor.textContent = "\u5B9E\u9A8C\u8BB0\u5F55\u4E0E\u5206\u6790\u5E73\u53F0";
    header.append(descriptor, motionButton());
    gate.prepend(header);
    const story = document.createElement("section");
    story.className = "auth-story";
    story.setAttribute("aria-label", "\u955C\u6790\u529F\u80FD\u4ECB\u7ECD");
    story.innerHTML = `
    <figure class="auth-example" data-scene="observe" aria-labelledby="story-title">
      <div class="story-layer story-observe" data-layer="observe">
        <picture><source type="image/webp" srcset="/plate-studio-720.webp 720w, /plate-studio.webp 1536w" sizes="(max-width: 780px) min(520px, 95vw), (max-width: 1500px) 55vw, 800px"><img src="/optics-hero.svg" width="1536" height="1024" fetchpriority="high" alt="\u900F\u660E\u53CD\u5E94\u5B54\u4E2D\u4ECE\u7425\u73C0\u8272\u5230\u6D45\u9EC4\u8272\u7684\u6EB6\u6DB2\u793A\u610F"></picture>
      </div>
      <div class="story-layer story-record" data-layer="record" hidden aria-hidden="true">
        <div class="story-sheet"><span>\u5B9E\u9A8C\u7B14\u8BB0</span><strong>\u663E\u8272\u89C2\u5BDF\u8BB0\u5F55</strong><div class="sheet-rule"></div><p>\u6BD4\u8F83\u540C\u4E00\u753B\u9762\u4E2D\u7684\u6837\u672C\u989C\u8272\u3002</p><div class="sheet-image"></div><p>\u5DF2\u5C06\u89C2\u5BDF\u4E0E\u539F\u56FE\u4E00\u540C\u4FDD\u5B58\u3002</p></div>
      </div>
      <div class="story-layer story-analyze" data-layer="analyze" hidden aria-hidden="true"><img src="/optics-hero.svg" width="840" height="580" alt=""></div>
      <figcaption><span class="scene-caption">\u53CD\u5E94\u5B54\u793A\u610F</span><h2 id="story-title">\u89C2\u5BDF\u53CD\u5E94\u5B54\u7684\u663E\u8272\u53D8\u5316</h2></figcaption>
    </figure>
    <div class="auth-story-controls"><div class="auth-feature-switch" role="group" aria-label="\u5207\u6362\u529F\u80FD\u4ECB\u7ECD"></div><p class="auth-feature-copy" aria-live="polite">\u7528\u773C\u955C\u8BB0\u5F55\u5B9E\u9A8C\u73B0\u573A\uFF0C\u6838\u5BF9\u7167\u7247\u540E\u63D2\u5165\u5B9E\u9A8C\u6B63\u6587\u3002</p></div>`;
    const figure = story.querySelector("figure");
    const controls = story.querySelector(".auth-feature-switch");
    const layers = Array.from(story.querySelectorAll("[data-layer]"));
    const title = figure.querySelector("h2");
    const caption = figure.querySelector(".scene-caption");
    const description = story.querySelector(".auth-feature-copy");
    for (const chapter of chapters) {
      const button5 = document.createElement("button");
      button5.type = "button";
      button5.textContent = chapter.label;
      button5.dataset.story = chapter.key;
      button5.setAttribute("aria-pressed", String(chapter.key === "observe"));
      button5.addEventListener("click", () => {
        if (figure.dataset.scene === chapter.key) return;
        figure.dataset.scene = chapter.key;
        for (const layer of layers) layer.hidden = layer.dataset.layer !== chapter.key;
        for (const control of controls.children) control.setAttribute("aria-pressed", String(control === button5));
        title.textContent = chapter.title;
        caption.textContent = chapter.caption;
        description.textContent = chapter.text;
      });
      controls.append(button5);
    }
    gate.append(story);
  }

  // web/accounts.mjs
  var element = (id) => document.getElementById(id);
  var safe = (operation) => Promise.resolve().then(operation).catch((error) => toast(error.message, true));
  function createDialog(id, title, content) {
    const view2 = document.createElement("dialog");
    view2.id = id;
    view2.className = "cloud-dialog";
    view2.innerHTML = `<div class="dialog-header"><h2>${title}</h2><button class="icon-button" type="button" aria-label="\u5173\u95ED"><span aria-hidden="true" class="optic-mark">\xD7</span></button></div>${content}`;
    view2.querySelector("button").onclick = () => view2.close();
    document.body.append(view2);
    return view2;
  }
  function cooldown(button5, seconds) {
    const label = button5.textContent;
    button5.disabled = true;
    let remaining = seconds;
    button5.textContent = `${remaining} \u79D2\u540E\u91CD\u53D1`;
    const timer = setInterval(() => {
      remaining--;
      button5.textContent = remaining > 0 ? `${remaining} \u79D2\u540E\u91CD\u53D1` : label;
      if (remaining <= 0) {
        clearInterval(timer);
        button5.disabled = false;
      }
    }, 1e3);
  }
  function setWorkspaceInert(locked) {
    for (const area of document.querySelectorAll(".app-shell, .sidebar, .scientific-skip")) area.inert = locked;
  }
  async function mountGate(accept) {
    const gate = document.createElement("section");
    gate.id = "cloud-auth";
    gate.className = "cloud-gate";
    gate.innerHTML = `<form class="auth-card" id="auth-form"><img src="/favicon.svg" alt="\u955C\u6790"><div class="eyebrow">COLORLENS</div><h1 id="auth-title">\u767B\u5F55\u955C\u6790</h1><p id="auth-intro">\u7EE7\u7EED\u8BB0\u5F55\u5B9E\u9A8C\uFF0C\u67E5\u770B\u5206\u6790\u4E0E\u56E2\u961F\u534F\u4F5C\u3002</p><input id="auth-mode" type="hidden" value="login"><label id="auth-email-label">\u90AE\u7BB1<input id="auth-email" type="email" autocomplete="username" maxlength="254" required placeholder="name@example.com"></label><label id="auth-legacy-label" hidden>\u65E7\u7248\u767B\u5F55\u540D<input id="auth-username" autocomplete="username" maxlength="40"></label><label id="auth-nickname-label" hidden>\u6635\u79F0<input id="auth-nickname" autocomplete="nickname" maxlength="40" placeholder="\u53EF\u4E2D\u6587\u3001\u53EF\u91CD\u540D"></label><label id="auth-password-label"><span id="auth-password-title">\u5BC6\u7801</span><input id="auth-password" type="password" autocomplete="current-password" maxlength="128" required></label><label id="auth-invite-label" hidden>\u5B9E\u9A8C\u5BA4\u9080\u8BF7\u7801<input id="auth-invite" maxlength="100" autocomplete="off"></label><section id="auth-code-section"><label for="auth-code" id="auth-code-title">\u9A8C\u8BC1\u7801\uFF08\u9009\u586B\uFF09</label><div class="auth-code-row"><input id="auth-code" aria-labelledby="auth-code-title" aria-describedby="auth-code-hint" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6 \u4F4D\u90AE\u7BB1\u9A8C\u8BC1\u7801"><button class="button secondary" type="button" id="auth-send-code" data-optic="send">\u83B7\u53D6\u9A8C\u8BC1\u7801</button></div><p class="auth-code-hint" id="auth-code-hint">\u7559\u7A7A\u4F7F\u7528\u5BC6\u7801\uFF1B\u4E5F\u53EF\u586B\u5199\u9A8C\u8BC1\u7801\u76F4\u63A5\u767B\u5F55\u3002</p></section><button class="button primary full" id="auth-submit" data-optic="account">\u767B\u5F55</button><p id="auth-status" class="cloud-status" role="status" aria-live="polite"></p><div class="auth-links"><button id="auth-forgot" class="text-button" type="button">\u627E\u56DE\u5BC6\u7801</button><button id="auth-register" class="text-button" type="button">\u6CE8\u518C\u8D26\u53F7</button><button id="auth-back-login" class="text-button" type="button" hidden data-optic="back">\u8FD4\u56DE\u767B\u5F55</button></div><details class="auth-help" id="auth-help"><summary>\u65E7\u8D26\u53F7\u5E2E\u52A9</summary><p>\u6CA1\u6709\u7ED1\u5B9A\u90AE\u7BB1\u7684\u65E7\u8D26\u53F7\u53EF\u5148\u7528\u539F\u767B\u5F55\u540D\u8FDB\u5165\uFF0C\u518D\u7ED1\u5B9A\u90AE\u7BB1\u3002</p><button class="text-button" id="auth-legacy" type="button">\u4F7F\u7528\u65E7\u7248\u767B\u5F55\u540D</button></details><p class="auth-privacy">\u5B9E\u9A8C\u8D44\u6599\u6309\u8D26\u53F7\u9694\u79BB\u4FDD\u5B58\uFF0CAI \u5206\u6790\u9700\u53E6\u884C\u6388\u6743\u3002</p></form>`;
    const card = gate.querySelector(".auth-card");
    const password = card.querySelector("#auth-password");
    const passwordField = document.createElement("div");
    passwordField.className = "auth-password-field";
    const passwordLabel = password.closest("label");
    passwordLabel.before(passwordField);
    const reveal = document.createElement("button");
    reveal.type = "button";
    reveal.setAttribute("aria-controls", password.id);
    function showPassword(visible) {
      password.type = visible ? "text" : "password";
      reveal.textContent = visible ? "\u9690\u85CF" : "\u663E\u793A";
      reveal.setAttribute("aria-label", visible ? "\u9690\u85CF\u5BC6\u7801" : "\u663E\u793A\u5BC6\u7801");
    }
    passwordField.append(passwordLabel, reveal);
    showPassword(false);
    reveal.onclick = () => showPassword(password.type === "password");
    const logo = card.querySelector("img");
    const wordmark = card.querySelector(".eyebrow");
    wordmark.className = "auth-wordmark";
    wordmark.textContent = "\u955C\u6790 ColorLens";
    logo.alt = "";
    wordmark.prepend(logo);
    logo.width = 36;
    logo.height = 36;
    for (const input of card.querySelectorAll("input")) {
      input.name = input.id.replace("auth-", "");
      if (["email", "code", "username", "invite"].includes(input.name)) input.spellcheck = false;
    }
    mountAuthStory(gate, wordmark);
    document.body.append(gate);
    setWorkspaceInert(true);
    let challenge = null, verificationRequired = false, generation = 0, setup = location.hash.match(/^#setup\/([a-f0-9]{64})$/)?.[1] || "";
    const mailDeadlines = /* @__PURE__ */ new Map();
    const sendingMail = /* @__PURE__ */ new Set();
    let mailTimer;
    function updateMailButton() {
      clearTimeout(mailTimer);
      const email = element("auth-email").value.trim().toLowerCase();
      const seconds = Math.ceil(((mailDeadlines.get(email) || 0) - Date.now()) / 1e3);
      const pending = sendingMail.has(email);
      const button5 = element("auth-send-code");
      button5.disabled = pending || seconds > 0;
      button5.textContent = pending ? "\u6B63\u5728\u53D1\u9001\u2026" : seconds > 0 ? seconds + " \u79D2\u540E\u91CD\u53D1" : "\u83B7\u53D6\u9A8C\u8BC1\u7801";
      if (seconds > 0) mailTimer = setTimeout(updateMailButton, 1e3);
      else mailDeadlines.delete(email);
    }
    const invitation = location.hash.match(/^#join\/([a-zA-Z0-9_-]{1,100})$/)?.[1];
    if (setup) {
      element("auth-mode").value = "setup";
      history.replaceState(null, "", "#notebook");
    } else if (invitation) {
      element("auth-invite").value = invitation;
      element("auth-mode").value = "register";
      history.replaceState(null, "", "#notebook");
    }
    function modeChanged(clear = true) {
      updateMailButton();
      if (clear) showPassword(false);
      if (clear) {
        generation++;
        challenge = null;
        verificationRequired = false;
        element("auth-code").value = "";
        element("auth-password").value = "";
        element("auth-status").textContent = "";
      }
      const mode = element("auth-mode").value, legacy = ["legacy", "setup"].includes(mode), registration = mode === "register", login = mode === "login", code = !legacy, useCode = login && (verificationRequired || Boolean(element("auth-code").value.trim()));
      element("auth-title").textContent = { login: "\u767B\u5F55\u955C\u6790", register: "\u6CE8\u518C\u8D26\u53F7", reset: "\u627E\u56DE\u5BC6\u7801", legacy: "\u65E7\u8D26\u53F7\u767B\u5F55", setup: "\u521D\u59CB\u5316\u7BA1\u7406\u5458" }[mode];
      element("auth-intro").textContent = { login: "\u7EE7\u7EED\u8BB0\u5F55\u5B9E\u9A8C\uFF0C\u67E5\u770B\u5206\u6790\u4E0E\u56E2\u961F\u534F\u4F5C\u3002", register: "\u4F7F\u7528\u5B9E\u9A8C\u5BA4\u9080\u8BF7\u7801\u6CE8\u518C\uFF0C\u6635\u79F0\u53EF\u4E2D\u6587\u3001\u53EF\u91CD\u540D\u3002", reset: "\u9A8C\u8BC1\u90AE\u7BB1\u540E\u8BBE\u7F6E\u65B0\u5BC6\u7801\u3002", legacy: "\u767B\u5F55\u540E\u53EF\u5728\u8D26\u53F7\u8BBE\u7F6E\u4E2D\u7ED1\u5B9A\u90AE\u7BB1\u3002", setup: "\u521B\u5EFA\u6B64\u7A7A\u95F4\u7684\u9996\u4E2A\u7BA1\u7406\u5458\u3002" }[mode];
      element("auth-email-label").hidden = legacy;
      element("auth-email").required = !legacy;
      element("auth-email").disabled = legacy;
      element("auth-legacy-label").hidden = !legacy;
      element("auth-username").required = legacy;
      element("auth-username").disabled = !legacy;
      element("auth-nickname-label").hidden = !registration;
      element("auth-nickname").required = registration;
      element("auth-nickname").disabled = !registration;
      element("auth-invite-label").hidden = !registration;
      element("auth-invite").required = registration;
      element("auth-invite").disabled = !registration;
      element("auth-password").required = !useCode;
      element("auth-password").minLength = ["register", "reset", "setup"].includes(mode) ? 12 : 1;
      element("auth-password").autocomplete = ["register", "reset", "setup"].includes(mode) ? "new-password" : "current-password";
      element("auth-password-title").textContent = mode === "reset" ? "\u65B0\u5BC6\u7801\uFF08\u81F3\u5C11 12 \u4F4D\uFF09" : registration || mode === "setup" ? "\u5BC6\u7801\uFF08\u81F3\u5C11 12 \u4F4D\uFF09" : useCode ? "\u5BC6\u7801\uFF08\u9A8C\u8BC1\u7801\u767B\u5F55\u53EF\u4E0D\u586B\uFF09" : "\u5BC6\u7801";
      element("auth-code-section").hidden = !code;
      element("auth-code").required = code && (!login || verificationRequired);
      element("auth-code").disabled = !code;
      element("auth-code-title").textContent = login && !verificationRequired ? "\u9A8C\u8BC1\u7801\uFF08\u9009\u586B\uFF09" : "\u90AE\u7BB1\u9A8C\u8BC1\u7801";
      element("auth-code-hint").textContent = verificationRequired ? "\u8BF7\u586B\u5199\u90AE\u4EF6\u4E2D\u7684\u9A8C\u8BC1\u7801\uFF0C\u5B8C\u6210\u672C\u6B21\u90AE\u7BB1\u9A8C\u8BC1\u3002" : login ? "\u7559\u7A7A\u4F7F\u7528\u5BC6\u7801\uFF1B\u4E5F\u53EF\u586B\u5199\u9A8C\u8BC1\u7801\u76F4\u63A5\u767B\u5F55\u3002" : "\u9A8C\u8BC1\u7801 10 \u5206\u949F\u6709\u6548\uFF0C\u8BF7\u5728\u6B64\u8F93\u5165\u3002";
      element("auth-submit").textContent = { login: "\u767B\u5F55", register: "\u6CE8\u518C", reset: "\u91CD\u8BBE\u5BC6\u7801", legacy: "\u767B\u5F55\u65E7\u8D26\u53F7", setup: "\u521B\u5EFA\u7BA1\u7406\u5458" }[mode];
      element("auth-forgot").hidden = !login;
      element("auth-register").hidden = !login;
      element("auth-back-login").hidden = login || Boolean(setup);
      element("auth-help").hidden = !login;
    }
    const changeMode = (mode) => {
      element("auth-mode").value = mode;
      modeChanged();
      element("auth-title").tabIndex = -1;
      element("auth-title").focus();
    };
    element("auth-forgot").onclick = () => changeMode("reset");
    element("auth-register").onclick = () => changeMode("register");
    element("auth-back-login").onclick = () => changeMode("login");
    element("auth-legacy").onclick = () => changeMode("legacy");
    element("auth-code").addEventListener("input", () => modeChanged(false));
    element("auth-email").addEventListener("input", () => {
      generation++;
      challenge = null;
      verificationRequired = false;
      element("auth-code").value = "";
      modeChanged(false);
    });
    modeChanged(false);
    function openMailLink() {
      const link = location.hash.match(/^#email-login\/([a-f0-9]{32})\/(.+)$/);
      if (!link || gate.hidden) return;
      try {
        generation++;
        const email = decodeURIComponent(link[2]);
        element("auth-mode").value = "login";
        element("auth-email").value = email;
        verificationRequired = true;
        challenge = { id: link[1], email: email.trim().toLowerCase(), purpose: "login" };
        element("auth-code").value = "";
        element("auth-password").value = "";
        modeChanged(false);
        element("auth-status").textContent = "\u8BF7\u586B\u5199\u521A\u6536\u5230\u7684\u90AE\u7BB1\u9A8C\u8BC1\u7801\u3002";
        history.replaceState(null, "", "#notebook");
        element("auth-code").focus();
      } catch {
        element("auth-status").textContent = "\u90AE\u7BB1\u9A8C\u8BC1\u5165\u53E3\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u83B7\u53D6\u9A8C\u8BC1\u7801\u3002";
      }
    }
    openMailLink();
    window.addEventListener("hashchange", openMailLink);
    element("auth-send-code").onclick = async () => {
      const button5 = element("auth-send-code");
      if (!element("auth-email").reportValidity()) return;
      const mode = element("auth-mode").value;
      if (mode === "register" && !element("auth-invite").reportValidity()) return;
      const email = element("auth-email").value.trim().toLowerCase(), purpose = mode === "login" ? "login" : mode, revision = generation;
      sendingMail.add(email);
      updateMailButton();
      element("auth-status").textContent = "\u6B63\u5728\u53D1\u9001\u9A8C\u8BC1\u7801\u2026";
      try {
        const result = await request("/api/auth/send-code", { email, purpose, invite: element("auth-invite").value });
        mailDeadlines.set(email, Date.now() + result.retry_after * 1e3);
        if (revision !== generation) return;
        challenge = { id: result.challenge_id, email, purpose };
        element("auth-status").textContent = "\u7B26\u5408\u6761\u4EF6\u65F6\u9A8C\u8BC1\u7801\u5DF2\u53D1\u9001\uFF0C\u8BF7\u68C0\u67E5\u6536\u4EF6\u7BB1\u6216\u5783\u573E\u90AE\u4EF6\u3002";
        if (document.activeElement === button5 || document.activeElement === document.body) element("auth-code").focus();
      } catch (error) {
        if (revision === generation) element("auth-status").textContent = error.message;
      } finally {
        sendingMail.delete(email);
        updateMailButton();
      }
    };
    element("auth-form").onsubmit = async (event) => {
      event.preventDefault();
      const button5 = element("auth-submit"), mode = element("auth-mode").value, email = element("auth-email").value.trim().toLowerCase(), code = element("auth-code").value.trim(), revision = generation;
      button5.disabled = true;
      gate.inert = true;
      element("auth-status").textContent = "\u6B63\u5728\u9A8C\u8BC1\uFF0C\u8BF7\u7A0D\u5019\u2026";
      try {
        let result;
        if (mode === "legacy" || mode === "login" && !code && !verificationRequired) result = await request("/api/auth/login", { ...mode === "legacy" ? { username: element("auth-username").value } : { email }, password: element("auth-password").value });
        else if (mode === "setup") result = await request("/api/auth/register", { username: element("auth-username").value, password: element("auth-password").value, setup });
        else {
          const purpose = mode === "login" ? "login" : mode;
          if (!challenge || challenge.email !== email || challenge.purpose !== purpose) throw new Error("\u8BF7\u5148\u4E3A\u5F53\u524D\u90AE\u7BB1\u83B7\u53D6\u9A8C\u8BC1\u7801\u3002");
          const route = { login: "email-login", register: "register", reset: "reset-password" }[mode];
          result = await request("/api/auth/" + route, { email, challenge_id: challenge.id, code, ...mode === "login" ? {} : { password: element("auth-password").value }, ...mode === "register" ? { nickname: element("auth-nickname").value, invite: element("auth-invite").value } : {} });
        }
        if (revision !== generation) return;
        if (result.needs_email_verification) {
          verificationRequired = true;
          challenge = { id: result.challenge_id, email: result.email, purpose: "login" };
          password.value = "";
          showPassword(false);
          mailDeadlines.set(email, Date.now() + result.retry_after * 1e3);
          modeChanged(false);
          element("auth-status").textContent = "\u9996\u6B21\u767B\u5F55\u9700\u9A8C\u8BC1\u90AE\u7BB1\uFF0C\u9A8C\u8BC1\u7801\u5DF2\u53D1\u9001\uFF0C\u8BF7\u5728\u4E0A\u65B9\u586B\u5199\u3002";
          return;
        }
        element("auth-password").value = "";
        element("auth-code").value = "";
        setup = "";
        if (mode === "reset") {
          changeMode("login");
          element("auth-status").textContent = result.message;
          return;
        }
        accept(result);
      } catch (error) {
        if (revision === generation) element("auth-status").textContent = error.message;
      } finally {
        button5.disabled = false;
        gate.inert = false;
        if (!gate.hidden && revision === generation) {
          if (verificationRequired) element("auth-code").focus();
          else if (document.activeElement === document.body) button5.focus();
        } else if (!gate.hidden && mode === "reset") password.focus();
      }
    };
    try {
      const identity2 = await request("/api/auth/me");
      if (identity2.user) accept(identity2);
      else {
        const config = await request("/api/auth/config");
        if (!config.email_enabled) element("auth-status").textContent = "\u90AE\u7BB1\u670D\u52A1\u6682\u4E0D\u53EF\u7528\uFF1B\u5DF2\u9A8C\u8BC1\u8D26\u53F7\u4ECD\u53EF\u7528\u5BC6\u7801\u767B\u5F55\u3002";
      }
    } catch (error) {
      element("auth-status").textContent = error.message;
    }
  }
  function mountAccounts(onLogin) {
    let currentUser = null, bindChallenge = null;
    const button5 = document.createElement("button");
    button5.id = "cloud-account";
    button5.dataset.optic = "account";
    button5.className = "button secondary cloud-account-button";
    button5.textContent = "\u8D26\u53F7";
    document.querySelector(".topbar-right").append(button5);
    const view2 = createDialog("account-dialog", "\u8D26\u53F7\u4E0E\u8054\u7F51\u7A7A\u95F4", `<p id="account-name"></p><p id="account-email" class="cloud-status"></p><p class="cloud-warning">\u6635\u79F0\u53EF\u4E2D\u6587\u3001\u53EF\u91CD\u540D\uFF1B\u90AE\u7BB1\u662F\u552F\u4E00\u767B\u5F55\u6807\u8BC6\uFF0C\u6570\u636E\u4E0E\u6743\u9650\u7ED1\u5B9A\u72EC\u7ACB\u8D26\u53F7 ID\u3002\u7BA1\u7406\u5458\u53EF\u7BA1\u7406\u6210\u5458\u767B\u5F55\u6743\u9650\uFF0C\u4F46\u5E94\u7528\u6CA1\u6709\u67E5\u770B\u4ED6\u4EBA\u7B14\u8BB0\u7684\u5165\u53E3\u3002</p><h3>\u4FEE\u6539\u6635\u79F0</h3><form id="nickname-form"><label>\u6635\u79F0<input id="profile-nickname" maxlength="40" required autocomplete="nickname"></label><button class="button secondary">\u4FDD\u5B58\u6635\u79F0</button></form><div id="admin-controls" hidden><h3>\u9080\u8BF7\u5B9E\u9A8C\u4F19\u4F34</h3><p>\u6CE8\u518C\u5FC5\u987B\u540C\u65F6\u6301\u6709\u5B9E\u9A8C\u5BA4\u9080\u8BF7\u7801\uFF0C\u5E76\u9A8C\u8BC1\u81EA\u5DF1\u7684\u90AE\u7BB1\uFF1B\u540C\u540D\u4E0D\u4F1A\u8986\u76D6\u5176\u4ED6\u4EBA\u7684\u8BB0\u5F55\u3002</p><button class="button secondary" id="create-invite">\u67E5\u770B / \u83B7\u53D6\u9080\u8BF7\u7801</button><pre id="invite-output" hidden></pre><h3>\u6210\u5458\u7BA1\u7406</h3><div class="cloud-members" id="member-list"></div></div><h3>\u7ED1\u5B9A / \u66F4\u6362\u767B\u5F55\u90AE\u7BB1</h3><form id="bind-form"><label>\u65B0\u7684\u767B\u5F55\u90AE\u7BB1<input id="bind-email" type="email" required maxlength="254" autocomplete="email"></label><label>\u5F53\u524D\u8D26\u53F7\u5BC6\u7801<input id="bind-current" type="password" required maxlength="128" autocomplete="current-password"></label><button class="button secondary" type="button" id="bind-send-code">\u53D1\u9001\u65B0\u90AE\u7BB1\u9A8C\u8BC1\u7801</button><label>\u65B0\u90AE\u7BB1\u6536\u5230\u7684\u9A8C\u8BC1\u7801<input id="bind-code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="button secondary">\u9A8C\u8BC1\u5E76\u7ED1\u5B9A</button></form><h3>\u66F4\u6539\u5BC6\u7801</h3><form id="password-form"><label>\u5F53\u524D\u5BC6\u7801<input id="password-current" type="password" autocomplete="current-password" required maxlength="128"></label><label>\u65B0\u5BC6\u7801\uFF0812\u2013128 \u5B57\u7B26\uFF09<input id="password-new" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label><button class="button secondary">\u4FEE\u6539\u5E76\u9000\u51FA\u6240\u6709\u8BBE\u5907</button></form><div class="cloud-actions"><button class="button secondary" id="cloud-logout">\u9000\u51FA\u5F53\u524D\u8D26\u53F7</button></div><p id="account-status" class="cloud-status" role="status"></p>`);
    const accept = (result) => {
      currentUser = result.user;
      if (result.csrf) window.COLORLENS.token = result.csrf;
      element("cloud-auth").hidden = true;
      button5.textContent = currentUser.username + " \xB7 \u8D26\u53F7";
      element("account-name").textContent = currentUser.username + (currentUser.role === "admin" ? " \xB7 \u7BA1\u7406\u5458" : " \xB7 \u666E\u901A\u6210\u5458");
      element("account-email").textContent = currentUser.email ? currentUser.email + " \xB7 " + (currentUser.email_verified ? "\u90AE\u7BB1\u5DF2\u9A8C\u8BC1" : "\u5F85\u9A8C\u8BC1") : "\u65E7\u7248\u8D26\u53F7\u5C1A\u672A\u7ED1\u5B9A\u90AE\u7BB1\uFF0C\u8BF7\u5728\u6B64\u9A8C\u8BC1\u7ED1\u5B9A\uFF1B\u5DF2\u6709\u5B9E\u9A8C\u4F1A\u5B8C\u6574\u4FDD\u7559\u3002";
      element("profile-nickname").value = currentUser.username;
      element("bind-email").value = currentUser.email || "";
      element("admin-controls").hidden = currentUser.role !== "admin";
      onLogin({ user: currentUser, csrf: window.COLORLENS.token });
    };
    const status = (message) => {
      element("account-status").textContent = message;
    };
    async function members() {
      const result = await request("/api/auth/members", {}), list = element("member-list");
      list.replaceChildren();
      for (const user of result.members) {
        const row = document.createElement("div"), label = document.createElement("span");
        label.textContent = `${user.username} \xB7 ${user.email || "\u65E7\u8D26\u53F7\u672A\u7ED1\u5B9A\u90AE\u7BB1"} \xB7 ${user.role === "admin" ? "\u7BA1\u7406\u5458" : "\u6210\u5458"}${user.disabled ? "\uFF08\u5DF2\u505C\u7528\uFF09" : ""}`;
        row.append(label);
        if (user.role !== "admin") {
          const control = document.createElement("button");
          const operation = user.disabled ? "\u542F\u7528" : "\u505C\u7528";
          control.className = "text-button";
          control.textContent = operation;
          control.onclick = () => safe(async () => {
            const administrator = currentUser?.id;
            if (!await window.ColorLensConfirmAction(operation + "\u6210\u5458\u8D26\u53F7", operation + "\u201C" + (user.email || user.username) + "\u201D\u7684\u767B\u5F55\u6743\u9650\uFF1F", { invoker: control }) || !view2.open || !control.isConnected || currentUser?.id !== administrator) return;
            await request("/api/auth/disable", { id: user.id, disabled: !user.disabled });
            await members();
          });
          row.append(control);
        }
        list.append(row);
      }
    }
    button5.onclick = () => safe(async () => {
      await window.ColorLensNotebook.flush();
      status("");
      if (currentUser.role === "admin") await members();
      view2.showModal();
    });
    element("create-invite").onclick = () => safe(async () => {
      const result = await request("/api/auth/invite", {});
      element("invite-output").textContent = (result.shared ? "\u5171\u4EAB\u5B9E\u9A8C\u5BA4\u9080\u8BF7\u7801\uFF1A" : "\u4E00\u6B21\u6027\u9080\u8BF7\u7801\uFF1A") + result.invite + "\n\u9080\u8BF7\u5165\u53E3\uFF1A" + location.origin + "/#join/" + result.invite + "\n" + (result.shared ? "\u53EF\u4F9B\u5B9E\u9A8C\u4F19\u4F34\u91CD\u590D\u4F7F\u7528\uFF1B\u4ECD\u9700\u5206\u522B\u9A8C\u8BC1\u90AE\u7BB1\u3002" : "7 \u5929\u6709\u6548\uFF0C\u4EC5\u53EF\u4F7F\u7528\u4E00\u6B21\u3002");
      element("invite-output").hidden = false;
    });
    element("nickname-form").onsubmit = (event) => {
      event.preventDefault();
      safe(async () => {
        const result = await request("/api/auth/profile", { nickname: element("profile-nickname").value });
        accept(result);
        status("\u6635\u79F0\u5DF2\u4FDD\u5B58\uFF1B\u8D26\u53F7 ID\u3001\u90AE\u7BB1\u548C\u6240\u6709\u5B9E\u9A8C\u8BB0\u5F55\u4E0D\u53D8\u3002");
      });
    };
    element("cloud-logout").onclick = () => safe(async () => {
      await window.ColorLensNotebook.flush();
      if (window.ColorLensGlasses && !await window.ColorLensGlasses.confirmExit()) return;
      await request("/api/auth/logout", {});
      location.href = "/";
    });
    element("password-form").onsubmit = (event) => {
      event.preventDefault();
      safe(async () => {
        await window.ColorLensNotebook.flush();
        await request("/api/auth/password", { current: element("password-current").value, password: element("password-new").value });
        location.href = "/";
      });
    };
    for (const id of ["bind-email", "bind-current"]) element(id).addEventListener("input", () => {
      bindChallenge = null;
    });
    element("bind-send-code").onclick = async () => {
      const control = element("bind-send-code");
      if (!element("bind-email").reportValidity() || !element("bind-current").reportValidity()) return;
      control.disabled = true;
      try {
        const result = await request("/api/auth/send-code", { email: element("bind-email").value, purpose: "bind", current: element("bind-current").value });
        bindChallenge = { id: result.challenge_id, email: element("bind-email").value.trim().toLowerCase() };
        status(result.message);
        cooldown(control, result.retry_after);
      } catch (error) {
        status(error.message);
        control.disabled = false;
      }
    };
    element("bind-form").onsubmit = (event) => {
      event.preventDefault();
      safe(async () => {
        const email = element("bind-email").value.trim().toLowerCase();
        if (!bindChallenge || bindChallenge.email !== email) throw new Error("\u8BF7\u5148\u83B7\u53D6\u5F53\u524D\u65B0\u90AE\u7BB1\u7684\u9A8C\u8BC1\u7801\u3002");
        await window.ColorLensNotebook.flush();
        const result = await request("/api/auth/bind-email", { email, current: element("bind-current").value, challenge_id: bindChallenge.id, code: element("bind-code").value });
        accept(result);
        element("bind-current").value = "";
        element("bind-code").value = "";
        bindChallenge = null;
        status("\u767B\u5F55\u90AE\u7BB1\u5DF2\u7ED1\u5B9A\uFF0C\u5176\u4ED6\u8BBE\u5907\u5DF2\u9000\u51FA\u3002\u539F\u5B9E\u9A8C\u8BB0\u5F55\u5B8C\u6574\u4FDD\u7559\u3002");
      });
    };
    safe(() => mountGate((result) => {
      setWorkspaceInert(false);
      accept(result);
    }));
  }

  // src/qpcr.mjs
  var qpcrMethods = { dct: "\u5185\u53C2\u5F52\u4E00\u5316 \xB7 2^(-\u0394Ct)", ddct: "\u76F8\u5BF9\u8868\u8FBE\u500D\u6570 \xB7 2^(-\u0394\u0394Ct)", efficiency: "\u7B49\u6548\u7387\u6821\u6B63 \xB7 (1+\u6548\u7387)^(-\u0394\u0394Ct)", pfaffl: "Pfaffl \xB7 \u76EE\u6807/\u5185\u53C2\u4E0D\u540C\u6548\u7387", standard: "\u6807\u51C6\u66F2\u7EBF \xB7 \u5DF2\u77E5\u6807\u51C6\u54C1\u6A21\u677F\u91CF" };

  // web/chart-inspection.mjs
  function append(parent, tag3, className, text2) {
    const element11 = document.createElement(tag3);
    if (className) element11.className = className;
    if (text2) element11.textContent = text2;
    parent.append(element11);
    return element11;
  }
  var pointSelector = "[data-chart-reading], circle:has(title)";
  var readingOf = (point) => point?.dataset.chartReading ?? point?.querySelector("title")?.textContent ?? "";
  function mountChartInspection(viewport, series, { onSelect } = {}) {
    viewport.classList.add("spectral-chart-viewport");
    const panel = document.createElement("div");
    panel.className = "spectral-chart-inspection";
    const legend = append(panel, "ul", "spectral-chart-legend");
    legend.setAttribute("aria-label", "\u56FE\u4F8B");
    for (const { name, mark } of series) {
      const item = append(legend, "li", "spectral-chart-legend-item");
      const icon = append(item, "span", "spectral-chart-mark");
      icon.dataset.mark = mark;
      icon.setAttribute("aria-hidden", "true");
      append(item, "span", "", name);
    }
    const label = append(panel, "label", "spectral-chart-pick", "\u67E5\u770B\u6570\u636E\u70B9");
    const select = append(label, "select");
    select.add(new Option("\u8BF7\u9009\u62E9", ""));
    const value = append(panel, "output", "spectral-chart-reading");
    value.setAttribute("aria-live", "polite");
    const hint = append(panel, "div", "spectral-chart-tooltip");
    hint.hidden = true;
    hint.setAttribute("aria-hidden", "true");
    let points = [];
    let selected;
    const pointAt = (target) => target instanceof Element ? target.closest(pointSelector) : null;
    function choose(point) {
      selected?.removeAttribute("data-chart-selected");
      if (selected instanceof HTMLButtonElement) selected.setAttribute("aria-pressed", "false");
      selected = point;
      if (selected) selected.dataset.chartSelected = "";
      if (selected instanceof HTMLButtonElement) selected.setAttribute("aria-pressed", "true");
      const text2 = readingOf(selected);
      if (value.textContent !== text2) value.textContent = text2;
      onSelect?.(selected);
    }
    function refresh({ preserveSelection = true } = {}) {
      const previous = preserveSelection ? select.value : "";
      points = [...viewport.querySelectorAll(pointSelector)];
      while (select.options.length > points.length + 1) select.remove(select.options.length - 1);
      points.forEach((point, index) => {
        const text2 = readingOf(point);
        const option5 = select.options[index + 1];
        if (!option5) select.add(new Option(text2, String(index)));
        else if (option5.textContent !== text2) option5.textContent = text2;
      });
      label.hidden = !points.length;
      select.disabled = !points.length;
      select.value = previous !== "" && points[Number(previous)] ? previous : "";
      choose(select.value === "" ? void 0 : points[Number(select.value)]);
      hint.hidden = true;
    }
    select.addEventListener("change", () => choose(select.value === "" ? void 0 : points[Number(select.value)]));
    viewport.addEventListener("click", (event) => {
      const index = points.indexOf(pointAt(event.target));
      if (index < 0) return;
      select.value = String(index);
      choose(points[index]);
    });
    viewport.addEventListener("pointerover", (event) => {
      const point = pointAt(event.target);
      if (!point || point === pointAt(event.relatedTarget) || event.pointerType !== "mouse") return;
      hint.textContent = readingOf(point);
      hint.hidden = false;
      const left = Math.min(event.clientX + 12, window.innerWidth - hint.offsetWidth - 8);
      const top = Math.min(event.clientY + 12, window.innerHeight - hint.offsetHeight - 8);
      hint.style.left = Math.max(8, left) + "px";
      hint.style.top = Math.max(8, top) + "px";
    });
    viewport.addEventListener("pointerout", (event) => {
      if (pointAt(event.target) !== pointAt(event.relatedTarget)) hint.hidden = true;
    });
    viewport.before(panel);
    refresh();
    return { panel, refresh };
  }
  function chartMarkup(plot2) {
    const copy = plot2.cloneNode(true);
    copy.querySelector("[data-chart-selected]")?.removeAttribute("data-chart-selected");
    return new XMLSerializer().serializeToString(copy);
  }

  // web/qpcr-chart.mjs
  var namespace = "http://www.w3.org/2000/svg";
  var format = (value) => value === 0 ? "0" : Math.abs(value) < 1e-3 || Math.abs(value) >= 1e4 ? value.toExponential(2) : String(Number(value.toPrecision(4)));
  function qpcrChartData(result, target) {
    const key2 = result.method === "standard" ? "quantity" : result.method === "dct" ? "normalized_expression" : "fold_change";
    const label = key2 === "quantity" ? "\u6A21\u677F\u91CF\uFF08" + result.quantity_unit + "\uFF09" : key2 === "fold_change" ? "\u76F8\u5BF9\u8868\u8FBE\u500D\u6570 RQ" : "\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF";
    const grouped = /* @__PURE__ */ new Map();
    for (const row of result.rows.filter((item) => item.target === target)) {
      const value = row[key2];
      if (!Number.isFinite(value)) throw new Error("\u7ED3\u679C\u5305\u542B\u65E0\u6CD5\u7ED8\u56FE\u7684\u6570\u503C\uFF0C\u8BF7\u68C0\u67E5\u539F\u59CB\u8BA1\u7B97\u3002");
      if (!grouped.has(row.group)) grouped.set(row.group, []);
      grouped.get(row.group).push({ id: row.sample_id, value });
    }
    const groups = [...grouped].map(([name, points]) => {
      const mean = points.reduce((total, point) => total + point.value, 0) / points.length;
      const sd = points.length > 1 ? Math.sqrt(points.reduce((total, point) => total + (point.value - mean) ** 2, 0) / (points.length - 1)) : null;
      if (!Number.isFinite(mean) || sd !== null && !Number.isFinite(sd)) throw new Error("\u6570\u503C\u8DE8\u5EA6\u8D85\u51FA\u56FE\u5F62\u652F\u6301\u8303\u56F4\uFF0C\u8BF7\u67E5\u770B\u539F\u59CB\u7ED3\u679C\u8868\u3002");
      return { name, points, mean, sd };
    });
    if (!groups.length) throw new Error("\u6B64\u76EE\u6807\u57FA\u56E0\u6CA1\u6709\u53EF\u7ED8\u56FE\u7684\u6837\u672C\u3002");
    return { target, key: key2, label, groups };
  }
  function svgElement(parent, tag3, attributes = {}, text2) {
    const node7 = document.createElementNS(namespace, tag3);
    for (const [key2, value] of Object.entries(attributes)) node7.setAttribute(key2, String(value));
    if (text2 !== void 0) node7.textContent = text2;
    parent.append(node7);
    return node7;
  }
  function plot(data, result) {
    const width = Math.max(720, 140 + data.groups.length * 110), height = 460, left = 105, right = 25, top = 68, bottom = 108;
    const lower = Math.min(0, ...data.groups.map((group) => group.mean - (group.sd ?? 0))), upper = Math.max(...data.groups.flatMap((group) => [group.mean + (group.sd ?? 0), ...group.points.map((point) => point.value)]));
    const minimum = lower < 0 ? lower * 1.08 : 0, maximum2 = upper > minimum ? upper + (upper - minimum) * 0.12 : minimum + 1;
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum2) || !Number.isFinite(maximum2 - minimum)) throw new Error("\u6570\u503C\u8DE8\u5EA6\u8D85\u51FA\u56FE\u5F62\u5750\u6807\u652F\u6301\u8303\u56F4\uFF0C\u8BF7\u67E5\u770B\u7ED3\u679C\u8868\u3002");
    const ordinate = (value) => height - bottom - (value - minimum) / (maximum2 - minimum) * (height - top - bottom);
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", data.target + " " + data.label + "\uFF0C\u6837\u672C\u70B9\u548C\u7B97\u672F\u5747\u503C\xB1\u6837\u672CSD");
    svgElement(svg, "title", {}, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + data.target + " \xB7 " + data.label);
    svgElement(svg, "desc", {}, "\u6BCF\u70B9\u4E3A\u5408\u5E76\u6280\u672F\u884C\u540E\u7684\u4E00\u4E2A\u6837\u672CID\u3002\u77ED\u6A2A\u7EBF\u4E3A\u7B97\u672F\u5747\u503C\uFF0C\u8BEF\u5DEE\u7EBF\u4E3A\u6837\u672CSD\uFF0C\u4E0D\u662FSEM\u6216\u7F6E\u4FE1\u533A\u95F4\u3002\u4E0D\u8FDB\u884C\u663E\u8457\u6027\u68C0\u9A8C\u3002");
    svgElement(svg, "metadata", {}, JSON.stringify({ algorithm: result.algorithm, method: result.method, formula: result.formula, input_type: result.input_type, target: data.target, reference_gene: result.reference_gene, reference_config: result.reference_config, normalization: result.normalization, reference_summary: result.reference_summary, control_group: result.control_group, calibration: result.calibration, replicate_kind: result.replicate_kind, target_efficiency: result.target_efficiency, reference_efficiency: result.reference_efficiency, quantity_unit: result.quantity_unit, simulated: result.simulated, groups: data.groups }));
    svgElement(svg, "rect", { width, height, fill: "#ffffff" });
    const font = { "font-family": "Arial, Microsoft YaHei, sans-serif", fill: "#234335", "font-size": 12 };
    svgElement(svg, "text", { ...font, x: left, y: 26, "font-size": 17, "font-weight": 600 }, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + data.target + " \xB7 " + result.method_name);
    svgElement(svg, "text", { ...font, x: left, y: 47 }, "\u70B9\uFF1D\u6837\u672C ID\uFF1B\u6A2A\u7EBF\uFF1D\u7B97\u672F\u5747\u503C\uFF1B\u8BEF\u5DEE\u7EBF\uFF1D\u6837\u672C SD\uFF08n<2 \u4E0D\u663E\u793A\uFF09\uFF1B\u65E0\u663E\u8457\u6027\u6807\u8BB0");
    for (let tick = 0; tick <= 4; tick++) {
      const value = minimum + (maximum2 - minimum) * tick / 4, position = ordinate(value);
      svgElement(svg, "line", { x1: left, y1: position, x2: width - right, y2: position, stroke: "#e1e8df" });
      svgElement(svg, "text", { ...font, x: left - 12, y: position + 4, "text-anchor": "end" }, format(value));
    }
    svgElement(svg, "text", { ...font, x: left, y: top - 8 }, data.label);
    svgElement(svg, "line", { x1: left, y1: ordinate(0), x2: width - right, y2: ordinate(0), stroke: "#809384" });
    const spacing = (width - left - right) / data.groups.length;
    for (const [index, group] of data.groups.entries()) {
      const center = left + spacing * (index + 0.5);
      if (group.sd !== null) {
        svgElement(svg, "line", { x1: center, y1: ordinate(group.mean - group.sd), x2: center, y2: ordinate(group.mean + group.sd), stroke: "#315d49", "stroke-width": 2 });
        for (const endpoint of [group.mean - group.sd, group.mean + group.sd]) svgElement(svg, "line", { x1: center - 9, y1: ordinate(endpoint), x2: center + 9, y2: ordinate(endpoint), stroke: "#315d49", "stroke-width": 2 });
      }
      for (const [pointIndex, point] of group.points.entries()) {
        const jitter = group.points.length === 1 ? 0 : (pointIndex * 7 % 13 - 6) * 3;
        const circle = svgElement(svg, "circle", { cx: center + jitter, cy: ordinate(point.value), r: 4, fill: "#648e72", "fill-opacity": 0.7 });
        svgElement(circle, "title", {}, point.id + " \xB7 " + group.name + " \xB7 " + format(point.value));
      }
      svgElement(svg, "line", { x1: center - 24, y1: ordinate(group.mean), x2: center + 24, y2: ordinate(group.mean), stroke: "#173c2b", "stroke-width": 3 });
      const label = svgElement(svg, "text", { ...font, x: center, y: height - bottom + 24, "text-anchor": "middle" }, group.name.length > 12 ? group.name.slice(0, 11) + "\u2026" : group.name);
      svgElement(label, "title", {}, group.name);
      svgElement(svg, "text", { ...font, x: center, y: height - bottom + 44, "text-anchor": "middle" }, "\u6837\u672C ID n=" + group.points.length);
    }
    svgElement(svg, "text", { ...font, x: left, y: height - 30 }, "\u6837\u672C\u5206\u7EC4 \xB7 " + (result.replicate_kind === "biological" ? "\u7528\u6237\u58F0\u660E\u4E3A\u72EC\u7ACB\u751F\u7269\u6837\u672C" : "\u672A\u58F0\u660E\u72EC\u7ACB\u751F\u7269\u91CD\u590D\uFF0Cn \u4E0D\u89E3\u91CA\u4E3A\u751F\u7269\u5B66 n"));
    svgElement(svg, "text", { ...font, x: left, y: height - 10 }, "\u56FE\u5F62\u4F9D\u636E\u5F53\u524D\u6837\u672C\u7ED3\u679C\u751F\u6210\uFF1BSD \u53EF\u8DE8\u8FC7\u96F6\uFF0C\u4E0D\u8868\u793A\u771F\u5B9E\u8868\u8FBE\u91CF\u4E3A\u8D1F\u3002");
    return svg;
  }
  function renderQpcrChart(target, result) {
    const section = document.createElement("section");
    section.className = "qpcr-chart";
    const heading = document.createElement("h3");
    heading.textContent = "\u6837\u672C\u5206\u5E03\u4E0E\u5206\u7EC4\u63CF\u8FF0\u56FE";
    section.append(heading);
    const controls = document.createElement("div");
    controls.className = "cloud-actions spectral-chart-toolbar";
    const label = document.createElement("label");
    label.textContent = "\u76EE\u6807\u57FA\u56E0 ";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "\u56FE\u8868\u76EE\u6807\u57FA\u56E0");
    for (const gene of [...new Set(result.rows.map((row) => row.target))]) {
      const option5 = document.createElement("option");
      option5.value = gene;
      option5.textContent = gene;
      select.append(option5);
    }
    label.append(select);
    controls.append(label);
    const vector = document.createElement("button"), raster = document.createElement("button");
    for (const button5 of [vector, raster]) {
      button5.type = "button";
      button5.className = "button secondary";
    }
    vector.textContent = "\u5BFC\u51FA\u56FE\u5F62 SVG";
    raster.textContent = "\u5BFC\u51FA\u56FE\u5F62 PNG";
    controls.append(vector, raster);
    section.append(controls);
    const viewport = document.createElement("div");
    viewport.className = "qpcr-chart-viewport";
    viewport.tabIndex = 0;
    section.append(viewport);
    const status = document.createElement("p");
    status.className = "cloud-status";
    status.setAttribute("role", "status");
    section.append(status);
    target.append(section);
    const inspection = mountChartInspection(viewport, [
      { name: "\u6837\u672C ID", mark: "sample" },
      { name: "\u7B97\u672F\u5747\u503C", mark: "mean" },
      { name: "\u6837\u672C SD", mark: "sd" }
    ]);
    let current;
    function update() {
      viewport.replaceChildren();
      current = null;
      try {
        current = plot(qpcrChartData(result, select.value), result);
        viewport.append(current);
        status.textContent = "\u56FE\u5F62\u4EC5\u7528\u4E8E\u63CF\u8FF0\uFF1B\u672A\u8BA1\u7B97 p \u503C\u3002\u5BFC\u51FA\u4EC5\u5728\u4E3B\u52A8\u70B9\u51FB\u65F6\u6267\u884C\u3002";
      } catch (error) {
        status.textContent = error.message;
      }
      inspection.panel.hidden = !current;
      inspection.refresh({ preserveSelection: false });
      vector.disabled = raster.disabled = !current;
    }
    select.onchange = update;
    update();
    const blob = () => new Blob([chartMarkup(current)], { type: "image/svg+xml;charset=utf-8" });
    const filename = () => ("ColorLens-qPCR-" + select.value).replace(/[^\p{L}\p{N}_.-]/gu, "_").slice(0, 120);
    vector.onclick = () => {
      if (current) saveBlob(blob(), filename() + ".svg");
    };
    raster.onclick = async () => {
      if (!current) return;
      const svg = current, width = Number(svg.getAttribute("width")) * 2, height = Number(svg.getAttribute("height")) * 2;
      if (width > 8192 || width * height > 32e6) {
        status.textContent = "\u56FE\u5F62\u8FC7\u5BBD\uFF0C\u8BF7\u5BFC\u51FA SVG \u6216\u51CF\u5C11\u5206\u7EC4\u540E\u5BFC\u51FA PNG\u3002";
        return;
      }
      raster.disabled = true;
      select.disabled = true;
      const outputName = filename(), url = URL.createObjectURL(blob());
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(image, 0, 0, width, height);
        const output = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!output) throw new Error("PNG \u7F16\u7801\u5931\u8D25\uFF0C\u8BF7\u6539\u7528 SVG\u3002");
        saveBlob(output, outputName + ".png");
        status.textContent = "PNG \u5DF2\u4EA4\u7ED9\u6D4F\u89C8\u5668\u4E0B\u8F7D\u3002";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        URL.revokeObjectURL(url);
        raster.disabled = !current;
        select.disabled = false;
      }
    };
  }

  // web/qpcr.mjs
  var number = (value) => value === null || value === void 0 ? "\u2014" : typeof value === "number" ? String(Number(value.toPrecision(7))) : String(value);
  function textNode(target, tag3, value) {
    const node7 = document.createElement(tag3);
    node7.textContent = value;
    target.append(node7);
    return node7;
  }
  function resultTable(target, headers, values) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const table3 = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody"), heading = document.createElement("tr");
    for (const title of headers) {
      const cell = textNode(heading, "th", title);
      cell.scope = "col";
    }
    head.append(heading);
    for (const valuesRow of values) {
      const row = document.createElement("tr");
      for (const value of valuesRow) textNode(row, "td", number(value));
      body.append(row);
    }
    table3.append(head, body);
    scroll.append(table3);
    target.append(scroll);
  }
  function renderQpcrResult(target, result) {
    target.replaceChildren();
    target.classList.add("qpcr-output");
    textNode(target, "h3", result.method_name);
    textNode(target, "p", result.formula);
    textNode(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}\u5185\u53C2\uFF1A${result.reference_gene || "\u672A\u586B\u5199 / \u672C\u65B9\u6CD5\u4E0D\u4F7F\u7528"} \xB7 \u5BF9\u7167\uFF1A${result.control_group || "\u672C\u65B9\u6CD5\u4E0D\u4F7F\u7528"} \xB7 ${result.calibration === "paired" ? "\u6309 pair_id \u914D\u5BF9" : result.calibration === "group" ? "\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u7684\u5BF9\u7167\u6837\u672C\u5747\u503C" : "\u65E0\u5BF9\u7167\u6821\u51C6"}`);
    textNode(target, "p", `\u8F93\u5165\uFF1A${result.input_type === "multi_ct" ? "\u591A\u5185\u53C2\u539F\u59CB Ct \u957F\u8868" : result.input_type === "ct" ? "\u539F\u59CB Ct" : "\u5DF2\u6709 \u0394Ct"} \xB7 \u91CD\u590D\u58F0\u660E\uFF1A${{ biological: "\u72EC\u7ACB\u751F\u7269\u6837\u672C", technical: "\u4EC5\u6280\u672F\u91CD\u590D", unknown: "\u672A\u786E\u8BA4" }[result.replicate_kind]}${result.method === "standard" ? "" : result.input_type === "multi_ct" ? ` \xB7 \u76EE\u6807\u6548\u7387\uFF1A${number(result.target_efficiency)}%\uFF1B\u9010\u5185\u53C2\u6548\u7387\u89C1\u914D\u7F6E\u8868` : ` \xB7 \u4F7F\u7528\u7684\u76EE\u6807/\u5185\u53C2\u6548\u7387\uFF1A${number(result.target_efficiency)}% / ${number(result.reference_efficiency)}%`}`);
    textNode(target, "p", "\u540C\u4E00\u76EE\u6807\u57FA\u56E0 + \u6837\u672C ID \u7684\u6280\u672F\u884C\u5148\u5408\u5E76\uFF1Bn \u662F\u6837\u672C ID \u6570\uFF0C\u53EA\u6709\u660E\u786E\u58F0\u660E\u72EC\u7ACB\u751F\u7269\u91CD\u590D\u65F6\u624D\u6709\u751F\u7269\u5B66 n\u3002\u7EC4\u7EDF\u8BA1\u4E0D\u542B\u663E\u8457\u6027\u68C0\u9A8C\u3002");
    renderQpcrChart(target, result);
    if (result.input_type === "multi_ct") {
      textNode(target, "h3", "\u591A\u5185\u53C2\u914D\u7F6E \xB7 \u7528\u6237\u6307\u5B9A\uFF0C\u4E0D\u81EA\u52A8\u8BC1\u660E\u7A33\u5B9A");
      resultTable(target, ["\u5185\u53C2\u57FA\u56E0", "\u58F0\u660E\u6269\u589E\u6548\u7387 %"], result.reference_config.map((reference) => [reference.gene, reference.efficiency_percent]));
      textNode(target, "p", "\u6BCF\u4E2A\u57FA\u56E0\u5148\u72EC\u7ACB\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u518D\u5C06\u5404\u5185\u53C2\u76F8\u5BF9\u91CF\u7B49\u6743\u51E0\u4F55\u5F52\u4E00\u5316\u3002\u76EE\u6807\u6280\u672F\u5B54\u6570\u53EF\u4E0E\u5185\u53C2\u4E0D\u540C\uFF0C\u4E0D\u6309\u5B54\u53F7\u731C\u6D4B\u914D\u5BF9\u3002\u591A\u5185\u53C2 Pfaffl \u4E0D\u663E\u793A\u4F20\u7EDF \u0394Ct / \u0394\u0394Ct \u6216\u5355\u4E00\u5185\u53C2 Ct\u3002");
      const details = document.createElement("details");
      textNode(details, "summary", "\u67E5\u770B\u9010\u57FA\u56E0 Ct \u5747\u503C\u3001\u6280\u672F\u5B54\u6570\u4E0E\u539F\u59CB\u5B54\u4F4D\u6765\u6E90");
      resultTable(details, ["\u6837\u672C", "\u7EC4", "\u914D\u5BF9 ID", "\u57FA\u56E0", "\u89D2\u8272", "\u5E73\u5747 Ct", "\u6280\u672F\u5B54\u6570", "Ct \u6837\u672C SD"], result.gene_summary.map((row) => [row.sample_id, row.group, row.pair_id, row.gene, row.role === "reference" ? "\u5185\u53C2" : "\u76EE\u6807", row.mean_ct, row.technical_n, row.ct_sd]));
      resultTable(details, ["\u6837\u672C", "\u57FA\u56E0", "\u539F\u59CB Ct", "\u677F\u6B21\uFF08\u4E0D\u81EA\u52A8\u6821\u51C6\uFF09", "\u5B54\u4F4D"], result.gene_rows.map((row) => [row.sample_id, row.gene, row.ct, row.plate_id, row.well]));
      target.append(details);
    }
    if (result.method === "standard") {
      textNode(target, "h3", "\u6807\u51C6\u66F2\u7EBF\u4E0E\u6A21\u677F\u91CF \xB7 " + result.quantity_unit);
      resultTable(target, ["\u76EE\u6807", "\u659C\u7387", "\u622A\u8DDD", "R\xB2", "\u6548\u7387 %", "\u6807\u51C6\u4E0B\u9650", "\u6807\u51C6\u4E0A\u9650"], result.curves.map((curve) => [curve.target, curve.slope, curve.intercept, curve.r_squared, curve.efficiency_percent, curve.min_quantity, curve.max_quantity]));
      resultTable(target, ["\u6837\u672C", "\u76EE\u6807", "\u7EC4", "\u6280\u672F\u884C\u6570", "\u5E73\u5747 Ct", "\u6A21\u677F\u91CF\uFF08" + result.quantity_unit + "\uFF09", "\u662F\u5426\u5916\u63A8", "\u63D0\u793A"], result.rows.map((row) => [row.sample_id, row.target, row.group, row.technical_n, row.ct_target, row.quantity, row.extrapolated ? "\u662F" : "\u5426", row.warnings.join("\uFF1B")]));
    } else {
      textNode(target, "h3", "\u5404\u6837\u672C\u8868\u8FBE\u91CF\u7ED3\u679C");
      resultTable(target, ["\u6837\u672C", "\u76EE\u6807", "\u7EC4", "\u914D\u5BF9 ID", result.input_type === "multi_ct" ? "\u76EE\u6807\u6280\u672F\u5B54\u6570" : "\u6280\u672F\u884C\u6570", "\u5E73\u5747\u76EE\u6807 Ct", result.input_type === "multi_ct" ? "\u7EFC\u5408\u5185\u53C2 Ct\uFF08\u7B49\u6548\u7387\u65F6\uFF09" : "\u5E73\u5747\u5185\u53C2 Ct", "\u5E73\u5747 \u0394Ct", "\u5BF9\u7167 \u0394Ct", "\u0394\u0394Ct", "\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF", "\u8868\u8FBE\u500D\u6570 RQ", "log\u2082FC"], result.rows.map((row) => [row.sample_id, row.target, row.group, row.pair_id || "\u2014", row.technical_n, row.ct_target, row.ct_reference, row.delta_ct, row.calibrator_delta_ct, row.delta_delta_ct, row.normalized_expression, row.fold_change, row.log2_fold_change]));
    }
    textNode(target, "h3", "\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1");
    resultTable(target, ["\u76EE\u6807", "\u7EC4", "\u6837\u672C ID \u6570 n", "\u5DF2\u58F0\u660E\u751F\u7269\u5B66 n", "\u5E73\u5747 \u0394Ct", "\u0394Ct SD", "\u5E73\u5747\u5F52\u4E00\u5316\u91CF", "\u500D\u6570\u7B97\u672F\u5747\u503C", "\u500D\u6570\u51E0\u4F55\u5747\u503C", "\u500D\u6570 SD", "\u5E73\u5747\u6A21\u677F\u91CF", "\u63D0\u793A"], result.groups.map((group) => [group.target, group.group, group.n, group.biological_n, group.mean_delta_ct, group.sd_delta_ct, group.mean_normalized_expression, group.mean_fold_change, group.geometric_fold_change, group.sd_fold_change, group.mean_quantity, group.warnings.join("\uFF1B")]));
    for (const warning of result.warnings) textNode(target, "p", warning);
  }
  var element2 = (id) => document.getElementById("qpcr-" + id);
  var quoted = (value) => '"' + String(value).replaceAll('"', '""') + '"';
  function quickValues(raw, pairedColumns) {
    const content = raw.trim();
    if (!content) return [];
    return pairedColumns ? content.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const values = line.trim().split(/[,\t ]+/);
      if (values.length !== 2) throw new Error("\u539F\u59CB Ct \u6A21\u5F0F\u6BCF\u884C\u9700\u8981\u201C\u76EE\u6807Ct,\u5185\u53C2Ct\u201D\u4E24\u4E2A\u6570\u503C\uFF1B\u8BF7\u5148\u6C47\u603B\u6216\u5339\u914D\u6280\u672F\u91CD\u590D\u3002");
      return values;
    }) : content.split(/[,，;；\s]+/).filter(Boolean).map((value) => [value]);
  }
  function mountQpcr() {
    const panel = document.createElement("section");
    panel.id = "qpcr-workspace";
    panel.className = "panel qpcr-workspace";
    panel.hidden = true;
    panel.innerHTML = `<div class="panel-header"><div><span class="eyebrow">QPCR / RT-QPCR</span><h2>\u4ECE Ct / \u0394Ct \u5230\u53EF\u8FFD\u6EAF\u7684\u8868\u8FBE\u91CF\u7ED3\u679C</h2></div></div><p class="cloud-warning">\u5FEB\u6377\u4E0E\u6279\u91CF\u4E24\u79CD\u5165\u53E3\u4F7F\u7528\u540C\u4E00\u8BA1\u7B97\u5185\u6838\u3002\u0394Ct\uFF1D\u76EE\u6807 Ct\u2212\u5185\u53C2 Ct\u3002\u76F8\u5BF9\u8868\u8FBE\u500D\u6570\u4E0D\u662F\u7EDD\u5BF9\u62F7\u8D1D\u6570\uFF1B\u6807\u51C6\u66F2\u7EBF\u6CD5\u5FC5\u987B\u63D0\u4F9B\u5DF2\u77E5\u6807\u51C6\u54C1\uFF0CPfaffl \u5FC5\u987B\u63D0\u4F9B\u76EE\u6807\u548C\u5185\u53C2\u539F\u59CB Ct\u3002\u4E0D\u8FDB\u884C\u663E\u8457\u6027\u68C0\u9A8C\u3002</p><div class="qpcr-fields"><label>\u8F93\u5165\u7248\u672C<select id="qpcr-entrymode"><option value="quick">\u5FEB\u6377\u8BA1\u7B97 \xB7 \u5C11\u91CF\u6837\u672C</option><option value="batch">\u6279\u91CF\u5206\u6790 \xB7 CSV / Excel \u7C98\u8D34\u8868\u683C</option></select></label><label>\u8BA1\u7B97\u65B9\u6CD5<select id="qpcr-method">${Object.entries(qpcrMethods).map(([key2, label]) => `<option value="${key2}"${key2 === "ddct" ? " selected" : ""}>${label}</option>`).join("")}</select></label><label>\u8F93\u5165\u6570\u503C\u7C7B\u578B<select id="qpcr-input-type"><option value="dct">\u5DF2\u6709 \u0394Ct</option><option value="ct">\u539F\u59CB Ct\uFF08\u81EA\u52A8\u8BA1\u7B97 \u0394Ct\uFF09</option></select></label><label>\u76EE\u6807\u57FA\u56E0\uFF08\u6279\u91CF target \u5217\u53EF\u8986\u76D6\uFF09<input id="qpcr-target-gene" maxlength="80" placeholder="\u4F8B\u5982 IL6"></label><label id="qpcr-reference-label">\u5185\u53C2\u57FA\u56E0<input id="qpcr-reference-gene" maxlength="80" placeholder="\u4F8B\u5982 GAPDH\uFF1B\u9700\u6309\u5B9E\u9A8C\u9A8C\u8BC1\u7A33\u5B9A\u6027"></label><label id="qpcr-control-label">\u5BF9\u7167\u7EC4\u540D\u79F0<input id="qpcr-control-group" maxlength="80" value="\u5BF9\u7167\u7EC4"></label><label id="qpcr-treated-label">\u5FEB\u6377\u7248\u5904\u7406\u7EC4\u540D\u79F0<input id="qpcr-treated-group" maxlength="80" value="\u5904\u7406\u7EC4"></label><label id="qpcr-calibration-label">\u5BF9\u7167\u6821\u51C6\u65B9\u5F0F<select id="qpcr-calibration"><option value="group">\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u7684\u5BF9\u7167\u6837\u672C\u5747\u503C</option><option value="paired">\u914D\u5BF9\uFF1A\u6279\u91CF\u7528 pair_id\uFF0C\u5FEB\u6377\u6309\u884C\u4E00\u4E00\u5BF9\u5E94</option></select></label><label>\u91CD\u590D\u7C7B\u578B\u58F0\u660E<select id="qpcr-replicate-kind"><option value="unknown">\u672A\u786E\u8BA4 \xB7 \u4E0D\u79F0\u4E3A\u751F\u7269\u5B66 n</option><option value="biological">\u6BCF\u4E2A\u6837\u672C ID \u662F\u72EC\u7ACB\u751F\u7269\u6837\u672C</option><option value="technical">\u4EC5\u6280\u672F\u91CD\u590D \xB7 \u4E0D\u80FD\u7B97\u751F\u7269\u5B66 n</option></select></label><label id="qpcr-target-efficiency-label">\u76EE\u6807\u6269\u589E\u6548\u7387 %\uFF08100 \u8868\u793A\u6BCF\u8F6E\u7FFB\u500D\uFF09<input id="qpcr-target-efficiency" type="number" value="100" min="0.000001" max="200" step="any"></label><label id="qpcr-reference-efficiency-label">\u5185\u53C2\u6269\u589E\u6548\u7387 %<input id="qpcr-reference-efficiency" type="number" value="100" min="0.000001" max="200" step="any"></label></div><p id="qpcr-method-help" class="cloud-status"></p><div id="qpcr-quick" class="qpcr-quick"><label>\u6837\u672C / \u5904\u7406\u7EC4\u6570\u503C<textarea id="qpcr-quick-samples" rows="4" maxlength="12000" placeholder="\u6BCF\u884C\u4E00\u4E2A\u5DF2\u5408\u5E76\u6280\u672F\u91CD\u590D\u7684\u72EC\u7ACB\u6837\u672C \u0394Ct\uFF0C\u4F8B\u5982 4"></textarea></label><label id="qpcr-quick-controls-label">\u5BF9\u7167\u7EC4\u6570\u503C\uFF08\u53EA\u77E5\u9053\u5747\u503C\u5C31\u53EA\u586B\u4E00\u884C\uFF09<textarea id="qpcr-quick-controls" rows="4" maxlength="12000" placeholder="\u4F8B\u5982 6"></textarea></label><p>\u0394Ct \u53EF\u7528\u6362\u884C\u6216\u9017\u53F7\u5206\u9694\uFF1B\u539F\u59CB Ct \u6A21\u5F0F\u6BCF\u884C\u586B\u201C\u76EE\u6807Ct,\u5185\u53C2Ct\u201D\u3002\u5FEB\u6377\u7248\u6BCF\u884C\u4F1A\u751F\u6210\u4E00\u4E2A\u6837\u672C ID\uFF0C\u4E0D\u628A\u540C\u4E00\u884C\u5F53\u4F5C\u591A\u4E2A\u91CD\u590D\u3002\u9700\u8981\u540C\u4E00\u6837\u672C\u591A\u4E2A\u6280\u672F\u5B54\u65F6\u8BF7\u7528\u6279\u91CF\u7248\u3002</p></div><div id="qpcr-batch" hidden><div class="cloud-actions"><button id="qpcr-import" type="button" class="button secondary" data-optic="import">\u5BFC\u5165 CSV / TSV</button><span id="qpcr-filename">\u4E5F\u53EF\u76F4\u63A5\u7C98\u8D34\u5E26\u8868\u5934\u7684 Excel \u8868\u683C</span></div><label>\u6279\u91CF\u6570\u636E<textarea id="qpcr-csv" rows="9" maxlength="200000" spellcheck="false"></textarea></label><p id="qpcr-csv-help" class="cloud-status"></p><p>\u6BCF\u884C\u4E00\u6761\u8F93\u5165\uFF1B\u76F8\u540C target + sample_id \u7684\u591A\u884C\u5408\u5E76\u4E3A\u6280\u672F\u91CD\u590D\u3002\u4E0D\u540C\u72EC\u7ACB\u6837\u672C\u5FC5\u987B\u7528\u4E0D\u540C ID\uFF1Btarget \u53EF\u7701\u7565\uFF0Cpair_id \u4EC5\u5728\u914D\u5BF9\u65F6\u5FC5\u586B\u3002\u6700\u591A 512 \u884C\uFF0C\u4E0D\u81EA\u52A8\u5220\u9664\u5F02\u5E38\u6216\u672A\u6269\u589E\u6570\u636E\u3002</p></div><section id="qpcr-standards" hidden><h3>\u672C\u6279\u6B21\u5DF2\u77E5\u6807\u51C6\u54C1\uFF08\u4E0D\u53EF\u53EA\u586B \u0394Ct\uFF09</h3><label>\u6807\u51C6\u54C1\u8868\u683C<textarea id="qpcr-standards-csv" rows="5" maxlength="100000" placeholder="quantity,ct&#10;1,40&#10;10,36.6780719051&#10;100,33.3561438102"></textarea></label><label>\u6807\u51C6\u54C1\u6570\u91CF\u5355\u4F4D<input id="qpcr-quantity-unit" maxlength="40" placeholder="\u4F8B\u5982 copies/\u53CD\u5E94 \u6216 ng/\u53CD\u5E94\uFF0C\u5FC5\u987B\u4E0E\u6807\u51C6\u54C1\u4E00\u81F4"></label><p>\u81F3\u5C11 3 \u4E2A\u4E0D\u540C\u6B63\u6570\u91CF\u3002\u53EF\u52A0 target \u5217\uFF0C\u4E3A\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u522B\u63D0\u4F9B\u6807\u51C6\u3002\u5404\u6570\u91CF\u6280\u672F\u5B54\u5148\u5E73\u5747 Ct\uFF0C\u518D\u6309\u6D53\u5EA6\u7B49\u6743\u62DF\u5408\uFF1B\u8FD9\u4E0D\u4EE3\u8868\u5DF2\u9A8C\u8BC1\u5B9A\u91CF\u8303\u56F4\u3002\u672A\u81EA\u52A8\u6821\u6B63\u63D0\u53D6\u3001\u9006\u8F6C\u5F55\u6216\u7A00\u91CA\u3002</p></section><label class="cloud-consent"><input id="qpcr-assumptions" type="checkbox">\u6211\u786E\u8BA4\u8F93\u5165\u7C7B\u578B\u4E0E \u0394Ct \u5B9A\u4E49\uFF0C\u7406\u89E3\u6240\u9009\u65B9\u6CD5\u7684\u6548\u7387\u3001\u5185\u53C2\u3001\u5BF9\u7167/\u6807\u51C6\u54C1\u524D\u63D0\uFF1B\u8F6F\u4EF6\u65E0\u6CD5\u4EE3\u66FF\u539F\u59CB\u66F2\u7EBF\u4E0E\u5B9E\u9A8C\u6709\u6548\u6027\u68C0\u67E5\u3002</label><label class="cloud-consent"><input id="qpcr-simulated" type="checkbox">\u8FD9\u662F\u6A21\u62DF / \u6F14\u793A\u6570\u636E</label><div class="cloud-actions"><button id="qpcr-calculate" class="button primary" data-optic="graph">\u8BA1\u7B97\u8868\u8FBE\u91CF</button><button id="qpcr-save" class="button secondary" data-optic="write">\u4FDD\u5B58 qPCR \u5206\u6790\u5FEB\u7167</button><button id="qpcr-demo" class="button secondary">\u8F7D\u5165\u660E\u786E\u6807\u8BB0\u7684\u6A21\u62DF\u6570\u636E</button><button id="qpcr-clear" class="button secondary">\u6E05\u7A7A\u8F93\u5165\uFF0C\u5F00\u59CB\u65B0\u6570\u636E</button></div><p id="qpcr-status" class="cloud-status" role="status" aria-live="polite"></p><div id="qpcr-result" aria-live="polite"></div><input id="qpcr-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" hidden>`;
    document.getElementById("instrument-workspace").after(panel);
    const multiOption = document.createElement("option");
    multiOption.value = "multi_ct";
    multiOption.textContent = "\u591A\u5185\u53C2\u539F\u59CB Ct \xB7 \u957F\u8868\uFF082\u20135 \u4E2A\u5185\u53C2\uFF09";
    element2("input-type").append(multiOption);
    const configuration = document.createElement("section");
    configuration.id = "qpcr-multiref-config";
    configuration.hidden = true;
    configuration.innerHTML = '<h3>\u591A\u5185\u53C2\u914D\u7F6E</h3><label>\u5DF2\u9A8C\u8BC1\u5185\u53C2\u53CA\u5404\u81EA\u6548\u7387\uFF08CSV / TSV\uFF09<textarea id="qpcr-reference-genes-csv" rows="4" maxlength="20000" placeholder="gene,efficiency_percent&#10;GAPDH,100&#10;ACTB,100"></textarea></label><p>\u660E\u786E\u586B\u5199 2\u20135 \u4E2A\u4E0D\u540C\u5185\u53C2\uFF0C100 \u8868\u793A\u6269\u589E\u56E0\u5B50 2\u3002\u6240\u9009\u5185\u53C2\u9700\u81EA\u884C\u9A8C\u8BC1\u7A33\u5B9A\u6027\uFF1B\u672C\u529F\u80FD\u4E0D\u81EA\u52A8\u8FD0\u884C geNorm / NormFinder\u3002\u0394Ct / \u0394\u0394Ct \u6A21\u578B\u6BCF\u4E2A\u5185\u53C2\u586B 100\uFF1B\u7B49\u6548\u7387\u6CD5\u4E0E\u76EE\u6807\u6548\u7387\u76F8\u540C\uFF1B\u6548\u7387\u4E0D\u540C\u65F6\u7528 Pfaffl\uFF0C\u5E76\u586B\u5199\u76EE\u6807\u53CA\u6BCF\u4E2A\u5185\u53C2\u6548\u7387\u3002</p><p>\u539F\u59CB\u957F\u8868\u6BCF\u884C\u4E3A\u4E00\u4E2A\u6837\u672C\u3001\u4E00\u4E2A\u57FA\u56E0\u7684\u4E00\u6761 Ct\u3002\u6240\u6709\u6837\u672C\u9700\u63D0\u4F9B\u76F8\u540C\u76EE\u6807\u96C6\u5408\u548C\u6BCF\u4E2A\u6240\u9009\u5185\u53C2\uFF1B\u7F3A\u5931\u3001\u672A\u6269\u589E\u6216 Ct=0 \u4F1A\u62D2\u7EDD\uFF0C\u4E0D\u81EA\u52A8\u63D2\u8865\u3002\u53EF\u9644 plate_id / well \u8FFD\u6EAF\uFF0C\u4F46\u4E0D\u81EA\u52A8\u8FDB\u884C\u8DE8\u677F\u6821\u51C6\u3002</p>';
    element2("batch").before(configuration);
    const multiDemo = document.createElement("button");
    multiDemo.id = "qpcr-multiref-demo";
    multiDemo.className = "button secondary";
    multiDemo.type = "button";
    multiDemo.textContent = "\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E";
    element2("demo").after(multiDemo);
    let filename = "pasted-qpcr.csv", simulatedLocked = false, activeInputType = "dct";
    let currentMethod = element2("method").value;
    const inputTools = document.createElement("div");
    inputTools.className = "input-tools";
    const inputHeading = document.createElement("h3");
    inputHeading.textContent = "\u6837\u672C\u6570\u636E";
    inputTools.append(inputHeading, element2("demo"), multiDemo, element2("clear"));
    element2("quick").before(inputTools);
    element2("result").after(element2("save"));
    function invalidate() {
      state.instrumentResult = null;
      element2("save").hidden = true;
      element2("result").replaceChildren();
      element2("status").textContent = "\u8F93\u5165\u5DF2\u66F4\u6539\uFF0C\u8BF7\u91CD\u65B0\u8BA1\u7B97\uFF1B\u5DF2\u4FDD\u5B58\u7684\u5FEB\u7167\u4E0D\u4F1A\u6539\u52A8\u3002";
    }
    function sync() {
      currentMethod = element2("method").value;
      element2("save").hidden = state.instrumentResult?.measurement !== "qpcr";
      const method = element2("method").value, absolute = method === "standard", comparison = ["ddct", "efficiency", "pfaffl"].includes(method), rawRequired = ["pfaffl", "standard"].includes(method);
      if (absolute || rawRequired && element2("input-type").value === "dct") element2("input-type").value = "ct";
      element2("input-type").disabled = state.busy || absolute;
      element2("input-type").querySelector('option[value="dct"]').disabled = rawRequired;
      multiOption.disabled = absolute;
      element2("simulated").disabled = state.busy || simulatedLocked;
      if (element2("input-type").value !== activeInputType) {
        if (activeInputType === "multi_ct") element2("reference-gene").value = "";
        activeInputType = element2("input-type").value;
        for (const identifier2 of ["quick-samples", "quick-controls", "csv"]) element2(identifier2).value = "";
        element2("assumptions").checked = false;
        element2("status").textContent = "Ct\u3001\u0394Ct \u4E0E\u591A\u5185\u53C2\u957F\u8868\u4E0D\u80FD\u76F4\u63A5\u4E92\u6362\uFF1B\u5DF2\u6E05\u7A7A\u65E7\u6570\u503C\uFF0C\u8BF7\u6309\u65B0\u8F93\u5165\u7C7B\u578B\u91CD\u65B0\u586B\u5199\u3002";
      }
      const multi = element2("input-type").value === "multi_ct";
      if (multi) element2("entrymode").value = "batch";
      element2("entrymode").querySelector('option[value="quick"]').disabled = multi;
      configuration.hidden = !multi;
      const quick = element2("entrymode").value === "quick", raw = element2("input-type").value === "ct";
      element2("quick").hidden = !quick;
      element2("batch").hidden = quick;
      element2("standards").hidden = !absolute;
      element2("reference-label").hidden = absolute || multi;
      element2("target-gene").closest("label").hidden = multi;
      element2("control-label").hidden = !comparison;
      element2("calibration-label").hidden = !comparison;
      element2("quick-controls-label").hidden = !comparison;
      element2("treated-label").hidden = !quick;
      element2("target-efficiency-label").hidden = !["efficiency", "pfaffl"].includes(method);
      element2("reference-efficiency-label").hidden = method !== "pfaffl" || multi;
      const columns = multi ? "sample_id,group,gene,ct" : raw ? absolute ? "sample_id,group,ct_target" : "sample_id,group,ct_target,ct_reference" : "sample_id,group,delta_ct";
      element2("csv").placeholder = columns;
      element2("csv-help").textContent = "\u5FC5\u9700\u8868\u5934\uFF1A" + columns + "\uFF1BCSV \u6216\u5236\u8868\u7B26\u5206\u9694\uFF0C\u6570\u5B57\u4F7F\u7528\u5C0F\u6570\u70B9\u3002";
      element2("method-help").textContent = absolute ? "\u6807\u51C6\u66F2\u7EBF\u8BA1\u7B97\u4E0E\u6807\u51C6\u54C1\u540C\u5355\u4F4D\u7684\u6A21\u677F\u91CF\uFF0C\u4E0D\u662F\u76F4\u63A5\u7531 \u0394Ct \u5F97\u5230\u7684\u7EDD\u5BF9 mRNA \u8868\u8FBE\u91CF\u3002" : method === "pfaffl" ? "Pfaffl \u9700\u8981\u76EE\u6807\u548C\u5185\u53C2\u5404\u81EA\u7684\u539F\u59CB Ct\u3001\u5404\u81EA\u7684\u6269\u589E\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09\uFF0C\u4EE5\u53CA\u672C\u76EE\u6807\u57FA\u56E0\u5BF9\u7167\u3002\u6548\u7387\u4E0D\u540C\u4E0D\u80FD\u53EA\u7528 \u0394Ct\u3002" : method === "efficiency" ? "\u7B49\u6548\u7387\u6821\u6B63\u8981\u6C42\u76EE\u6807\u548C\u5185\u53C2\u5177\u6709\u76F8\u540C\u4E14\u5DF2\u9A8C\u8BC1\u7684\u6269\u589E\u6548\u7387\uFF1B\u4E0D\u540C\u6548\u7387\u8BF7\u9009 Pfaffl\u3002" : method === "dct" ? "\u6CA1\u6709\u5904\u7406/\u5BF9\u7167\u6BD4\u8F83\uFF0C\u53EA\u8BA1\u7B97\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF 2^(-\u0394Ct)\uFF1B\u57FA\u6570 2 \u9700\u8981\u63A5\u8FD1 100% \u7684\u6269\u589E\u6548\u7387\u3002" : "\u5148\u6309\u76EE\u6807\u57FA\u56E0\u9009\u62E9\u5BF9\u7167\uFF0C\u518D\u8BA1\u7B97 \u0394\u0394Ct \u548C 2^(-\u0394\u0394Ct)\u3002\u76EE\u6807\u53CA\u5185\u53C2\u6269\u589E\u6548\u7387\u5E94\u63A5\u8FD1 100% \u4E14\u76F8\u8FD1\u3002";
      if (multi) element2("csv-help").textContent += " \u53EF\u9009 pair_id,plate_id,well\uFF1B\u6BCF\u4E2A\u6837\u672C ID \u5FC5\u987B\u5305\u542B\u5168\u90E8\u76EE\u6807\u4E0E\u6240\u9009\u5185\u53C2\uFF0C\u6280\u672F\u5B54\u5148\u6309\u57FA\u56E0\u5206\u522B\u6C47\u603B\u3002";
      element2("quick-samples").placeholder = raw ? absolute ? "\u6BCF\u884C\u4E00\u4E2A\u76EE\u6807 Ct\uFF0C\u4F8B\u5982 35.6780719" : "\u6BCF\u884C \u76EE\u6807Ct,\u5185\u53C2Ct\uFF0C\u4F8B\u5982 24,20" : "\u6BCF\u884C\u4E00\u4E2A \u0394Ct\uFF0C\u4F8B\u5982 4";
      if (state.instrumentResult?.measurement === "qpcr") renderQpcrResult(element2("result"), state.instrumentResult);
      else element2("result").replaceChildren();
    }
    function payload() {
      const method = element2("method").value, raw = element2("input-type").value === "ct", absolute = method === "standard", comparison = ["ddct", "efficiency", "pfaffl"].includes(method), target = element2("target-gene").value.trim() || "\u76EE\u6807\u57FA\u56E0";
      let csv = element2("csv").value;
      if (element2("entrymode").value === "quick") {
        const samples = quickValues(element2("quick-samples").value, raw && !absolute), controls = comparison ? quickValues(element2("quick-controls").value, raw) : [];
        if (!samples.length) throw new Error("\u8BF7\u81F3\u5C11\u8F93\u5165\u4E00\u4E2A\u6837\u672C\u6570\u503C\u3002");
        if (comparison && !controls.length) throw new Error("\u6B64\u65B9\u6CD5\u9700\u8981\u5BF9\u7167\u7EC4\u6570\u503C\uFF1B\u6CA1\u6709\u5BF9\u7167\u53EF\u9009\u62E9 2^(-\u0394Ct)\u3002");
        if (comparison && element2("control-group").value.trim() === element2("treated-group").value.trim()) throw new Error("\u5FEB\u6377\u7248\u7684\u5BF9\u7167\u7EC4\u4E0E\u5904\u7406\u7EC4\u4E0D\u80FD\u540C\u540D\uFF0C\u4EE5\u514D\u6DF7\u6210\u540C\u4E00\u7EC4\u3002");
        if (comparison && element2("calibration").value === "paired" && controls.length !== samples.length) throw new Error("\u5FEB\u6377\u914D\u5BF9\u8981\u6C42\u5BF9\u7167\u548C\u6837\u672C\u884C\u6570\u4E00\u81F4\uFF0C\u5E76\u7531\u4F60\u786E\u8BA4\u6309\u8F93\u5165\u987A\u5E8F\u4E00\u4E00\u5BF9\u5E94\u3002");
        const lines = [["sample_id", "group", "target", "pair_id", ...raw ? absolute ? ["ct_target"] : ["ct_target", "ct_reference"] : ["delta_ct"]]];
        for (const [prefix, group, values] of [["C", element2("control-group").value, controls], ["S", element2("treated-group").value, samples]]) for (const [index, valuesRow] of values.entries()) lines.push([prefix + (index + 1), group, target, "P" + (index + 1), ...valuesRow]);
        csv = lines.map((line) => line.map(quoted).join(",")).join("\n");
      }
      return { assay_id: "qpcr", csv, method, input_type: element2("input-type").value, reference_genes_csv: element2("input-type").value === "multi_ct" ? element2("reference-genes-csv").value : null, target_gene: target, reference_gene: element2("reference-gene").value.trim(), control_group: element2("control-group").value.trim(), calibration: element2("calibration").value, replicate_kind: element2("replicate-kind").value, target_efficiency: element2("target-efficiency").value, reference_efficiency: element2("reference-efficiency").value, standards_csv: element2("standards-csv").value, quantity_unit: element2("quantity-unit").value.trim(), assumptions_confirmed: element2("assumptions").checked, simulated: element2("simulated").checked, filename, experiment: experiment(), mode: state.mode, ...window.ColorLensNotebook.analysisLink() };
    }
    async function calculate() {
      if (state.busy) return;
      setBusy(true, "\u8BA1\u7B97 qPCR\u2026");
      element2("status").textContent = "\u6B63\u5728\u8BA1\u7B97\u8868\u8FBE\u91CF\u2026";
      try {
        state.instrumentResult = await api("/api/instrument/analyze", payload());
        renderQpcrResult(element2("result"), state.instrumentResult);
        showArrival(element2("result"));
        element2("status").textContent = "\u8BA1\u7B97\u5B8C\u6210 \xB7 \u7ED3\u679C\u4EC5\u6839\u636E\u5F53\u524D\u8F93\u5165\uFF0C\u5C1A\u672A\u4FDD\u5B58\u3002";
      } catch (error) {
        state.instrumentResult = null;
        element2("result").replaceChildren();
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    async function save() {
      if (state.busy) return;
      if (state.instrumentResult?.measurement !== "qpcr") {
        element2("status").textContent = "\u8BF7\u5148\u8BA1\u7B97\u5F53\u524D qPCR \u8F93\u5165\uFF0C\u518D\u4FDD\u5B58\u3002";
        return;
      }
      try {
        await window.ColorLensNotebook.prepareAnalysis();
      } catch (error) {
        element2("status").textContent = error.message;
        return;
      }
      setBusy(true, "\u4FDD\u5B58 qPCR\u2026");
      try {
        const saved = await api("/api/instrument/export", payload());
        await window.ColorLensNotebook.analysisSaved(saved);
        state.savedId = saved.id;
        element2("status").textContent = "qPCR \u8F93\u5165\u3001\u65B9\u6CD5\u548C\u7ED3\u679C\u5DF2\u4FDD\u5B58\u5230\u539F\u5B9E\u9A8C\u3002\u65E5\u5E38\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u5728\u7EBF\u67E5\u770B\uFF0C\u4E0D\u9700\u8981\u4E0B\u8F7D\u3002";
        document.getElementById("saved-path").value = saved.path;
        document.getElementById("download-link").href = saved.download_url;
        document.getElementById("export-note").textContent = "\u4FDD\u5B58\u4E86\u539F\u59CB\u8F93\u5165\u8868\u3001\u65B9\u6CD5\u53CA\u6548\u7387/\u5BF9\u7167\u8BBE\u7F6E\u3001\u6837\u672C\u7ED3\u679C\u3001\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1\u548C\u6821\u9A8C\u6E05\u5355\u3002\u53EA\u6709\u4E3B\u52A8\u70B9\u51FB\u4E0B\u8F7D\u624D\u751F\u6210 ZIP\u3002" + (saved.simulated ? " \u6B64\u5FEB\u7167\u662F\u6A21\u62DF\u6570\u636E\u3002" : "");
        document.querySelector("#export-dialog>p").textContent = "qPCR \u8868\u8FBE\u91CF\u7ED3\u679C\u5DF2\u5173\u8054\u4FDD\u5B58\u3002";
        document.querySelector("#export-dialog .export-file-list").innerHTML = "<span>\u539F\u59CB\u8F93\u5165 CSV</span><span>\u6837\u672C\u7ED3\u679C CSV</span><span>\u5206\u7EC4\u7EDF\u8BA1 CSV</span><span>\u65B9\u6CD5\u4E0E\u53C2\u6570 JSON</span><span>\u6807\u51C6\u54C1\uFF08\u5982\u6709\uFF09</span><span>SHA-256 \u6E05\u5355</span>";
        if (element2("input-type").value === "multi_ct") for (const title of ["\u591A\u5185\u53C2\u914D\u7F6E\u4E0E\u6548\u7387", "\u9010\u57FA\u56E0\u539F\u59CB Ct", "\u9010\u57FA\u56E0\u4E0E\u5185\u53C2\u6C47\u603B"]) textNode(document.querySelector("#export-dialog .export-file-list"), "span", title);
        document.getElementById("export-dialog").showModal();
      } catch (error) {
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    function loadCsv(raw, name, simulated) {
      const columns = raw.split(/\r?\n/)[0].replace(/^\uFEFF/, "").split(/[,\t]/).map((value) => value.trim().replace(/^"|"$/g, ""));
      element2("entrymode").value = "batch";
      element2("csv").value = raw;
      element2("input-type").value = columns.includes("ct_target") ? "ct" : columns.includes("gene") && columns.includes("ct") ? "multi_ct" : "dct";
      activeInputType = element2("input-type").value;
      element2("quick-samples").value = "";
      element2("quick-controls").value = "";
      filename = name;
      simulatedLocked = Boolean(simulated);
      element2("simulated").checked = Boolean(simulated);
      element2("filename").textContent = name;
      element2("assumptions").checked = false;
      invalidate();
      sync();
      element2("status").textContent = "\u6570\u636E\u5DF2\u8F7D\u5165\uFF1B\u8BF7\u68C0\u67E5\u65B9\u6CD5\u3001\u5185\u53C2\u3001\u5BF9\u7167\u7EC4\u4E0E\u91CD\u590D\u7C7B\u578B\uFF0C\u518D\u786E\u8BA4\u5E76\u8BA1\u7B97\u3002";
    }
    const modeControls = ["entrymode", "method", "input-type"].map(element2);
    const readoutFields = ["quick-controls", "quick-samples", "csv", "standards-csv"];
    function hasInput(realOnly = false) {
      return (!realOnly || !element2("simulated").checked) && readoutFields.some((id) => element2(id).value.trim());
    }
    function clearInputs() {
      for (const id of [...readoutFields, "quantity-unit", "target-gene", "reference-gene", "reference-genes-csv"]) element2(id).value = "";
      simulatedLocked = false;
      element2("simulated").checked = false;
      element2("assumptions").checked = false;
      filename = "pasted-qpcr.csv";
      element2("filename").textContent = "\u4E5F\u53EF\u76F4\u63A5\u7C98\u8D34\u5E26\u8868\u5934\u7684 Excel \u8868\u683C";
      invalidate();
      sync();
    }
    panel.addEventListener("input", (event) => {
      if (event.target.matches("input,textarea,select") && !modeControls.includes(event.target) && !element2("result").contains(event.target)) invalidate();
    });
    for (const control of modeControls) control.addEventListener("change", async () => {
      const method = element2("method").value, type = element2("input-type").value;
      const nextType = method === "standard" || method === "pfaffl" && type === "dct" ? "ct" : type;
      if (nextType !== activeInputType && ["quick-controls", "quick-samples", "csv"].some((id) => element2(id).value.trim())) {
        const previousMethod = currentMethod, previousType = activeInputType, route = location.hash;
        element2("method").value = previousMethod;
        element2("input-type").value = previousType;
        if (!await window.ColorLensNotebook.confirmAction(
          "\u6E05\u7A7A\u8BFB\u6570\u5E76\u5207\u6362",
          "Ct\u3001\u0394Ct \u548C\u591A\u5185\u53C2\u957F\u8868\u4F7F\u7528\u4E0D\u540C\u683C\u5F0F\u3002\u5207\u6362\u540E\u8BF7\u6309\u65B0\u683C\u5F0F\u91CD\u65B0\u586B\u5199\u6837\u672C\u8BFB\u6570\u3002",
          { invoker: control }
        )) return;
        if (state.busy || state.assayId !== "qpcr" || location.hash !== route || currentMethod !== previousMethod || activeInputType !== previousType) return;
        element2("method").value = method;
        element2("input-type").value = type;
      }
      element2("assumptions").checked = false;
      invalidate();
      sync();
    });
    element2("calculate").onclick = calculate;
    element2("save").onclick = save;
    element2("import").onclick = () => element2("file").click();
    element2("file").onchange = async () => {
      const file = element2("file").files[0];
      if (!file) return;
      try {
        if (file.size > 2e6) throw new Error("CSV / TSV \u8BF7\u9009\u62E9 2 MB \u4EE5\u5185\u6587\u4EF6\uFF0C\u5E76\u63A7\u5236\u5728 512 \u884C\u4EE5\u5185\u3002");
        const bytes = await file.arrayBuffer();
        let raw;
        try {
          raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          raw = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
        }
        loadCsv(raw, file.name, simulatedLocked || element2("simulated").checked);
      } catch (error) {
        element2("status").textContent = error.message;
      } finally {
        element2("file").value = "";
      }
    };
    element2("demo").onclick = async () => {
      try {
        const demo2 = await api("/api/instrument/demo", { assay_id: "qpcr" });
        element2("method").value = demo2.method;
        element2("input-type").value = demo2.input_type;
        activeInputType = demo2.input_type;
        element2("target-gene").value = "IL6";
        element2("reference-gene").value = "GAPDH";
        element2("control-group").value = "\u5BF9\u7167\u7EC4";
        element2("treated-group").value = "\u5904\u7406\u7EC4";
        element2("calibration").value = "group";
        element2("replicate-kind").value = "biological";
        element2("quick-controls").value = "6\n6";
        element2("quick-samples").value = "4\n4";
        element2("csv").value = demo2.csv;
        filename = demo2.filename;
        element2("filename").textContent = filename;
        simulatedLocked = true;
        element2("simulated").checked = true;
        element2("assumptions").checked = false;
        invalidate();
        sync();
        element2("status").textContent = "\u5DF2\u8F7D\u5165\u6A21\u62DF\u6570\u636E\uFF1A\u5BF9\u7167 \u0394Ct=6\u3001\u5904\u7406 \u0394Ct=4\uFF0C\u9884\u671F \u0394\u0394Ct=-2\u3001\u8868\u8FBE\u500D\u6570=4\u3002\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002";
      } catch (error) {
        element2("status").textContent = error.message;
      }
    };
    element2("clear").onclick = async () => {
      const route = location.hash;
      if (await window.ColorLensNotebook.confirmAction("\u6E05\u7A7A qPCR \u8F93\u5165", "\u6E05\u7A7A\u672C\u9875\u8F93\u5165\u540E\u53EF\u4EE5\u5F00\u59CB\u4E00\u4EFD\u65B0\u6570\u636E\u3002\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u4ECD\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u67E5\u770B\u3002") && location.hash === route && state.assayId === "qpcr" && !state.busy) clearInputs();
    };
    multiDemo.onclick = async () => {
      if (state.busy) return;
      setBusy(true, "\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E\u2026");
      try {
        const demo2 = await api("/api/instrument/demo", { assay_id: "qpcr", input_type: "multi_ct" });
        element2("method").value = demo2.method;
        element2("input-type").value = "multi_ct";
        activeInputType = "multi_ct";
        element2("entrymode").value = "batch";
        element2("csv").value = demo2.csv;
        element2("reference-genes-csv").value = demo2.reference_genes_csv;
        element2("control-group").value = demo2.control_group;
        element2("calibration").value = demo2.calibration;
        element2("replicate-kind").value = demo2.replicate_kind;
        element2("target-efficiency").value = demo2.target_efficiency;
        simulatedLocked = true;
        element2("simulated").checked = true;
        element2("assumptions").checked = false;
        filename = demo2.filename;
        element2("filename").textContent = filename;
        invalidate();
        sync();
        element2("status").textContent = "\u5DF2\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E\uFF1AGAPDH / ACTB \u7B49\u6743\u5F52\u4E00\u5316\uFF0C\u5904\u7406\u7EC4\u9884\u671F\u8868\u8FBE\u500D\u6570 4\uFF1B\u6280\u672F\u5B54\u6570\u4E0D\u7B49\u3002\u8BF7\u786E\u8BA4\u5B9E\u9645\u65B9\u6CD5\u524D\u63D0\u3002";
      } catch (error) {
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    };
    async function restore(record) {
      const inputs = record.instrument_input;
      for (const key2 of ["method", "input_type", "target_gene", "reference_gene", "control_group", "calibration", "replicate_kind", "target_efficiency", "reference_efficiency", "standards_csv", "quantity_unit", "reference_genes_csv"]) if (inputs[key2] !== null && inputs[key2] !== void 0) element2(key2.replaceAll("_", "-")).value = inputs[key2];
      element2("entrymode").value = "batch";
      element2("csv").value = inputs.csv;
      element2("assumptions").checked = inputs.assumptions_confirmed;
      simulatedLocked = inputs.simulated;
      element2("simulated").checked = inputs.simulated;
      filename = inputs.filename || "restored-qpcr.csv";
      element2("filename").textContent = filename;
      activeInputType = inputs.input_type;
      element2("quick-samples").value = "";
      element2("quick-controls").value = "";
      for (const [key2, value] of Object.entries(record.experiment)) {
        const input = document.getElementById("experiment-" + key2.replaceAll("_", "-"));
        if (input) input.value = value;
      }
      document.getElementById("shared-experiment-name").value = record.experiment.name || "";
      state.instrumentResult = await api("/api/instrument/analyze", payload());
      sync();
      element2("status").textContent = "\u5DF2\u6309\u4FDD\u5B58\u7684 qPCR \u8F93\u5165\u4E0E\u65B9\u6CD5\u91CD\u65B0\u8BA1\u7B97\uFF0C\u539F\u5FEB\u7167\u6CA1\u6709\u88AB\u8986\u76D6\u3002";
    }
    sync();
    return { sync, save, restore, loadCsv, hasInput, clearInputs };
  }

  // src/elisa.mjs
  var elisaAssays = ["il6", "il10", "tnfa", "il1b", "ifng"];

  // web/elisa.mjs
  var element3 = (id) => document.getElementById("elisa-" + id);
  var number2 = (value) => value === null || value === void 0 ? "\u2014" : typeof value === "number" ? String(Number(value.toPrecision(7))) : String(value);
  function append2(target, tag3, value) {
    const node7 = document.createElement(tag3);
    if (value !== void 0) node7.textContent = value;
    target.append(node7);
    return node7;
  }
  function table(target, headings, rows2) {
    const scroll = append2(target, "div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const grid = append2(scroll, "table"), head = append2(grid, "thead"), header = append2(head, "tr"), body = append2(grid, "tbody");
    for (const title of headings) append2(header, "th", title).scope = "col";
    for (const values of rows2) {
      const row = append2(body, "tr");
      for (const value of values) append2(row, "td", number2(value));
    }
  }
  var svgNamespace = "http://www.w3.org/2000/svg";
  function svgNode(parent, tag3, attributes = {}, value) {
    const node7 = document.createElementNS(svgNamespace, tag3);
    for (const [key2, current] of Object.entries(attributes)) node7.setAttribute(key2, current);
    if (value !== void 0) node7.textContent = value;
    parent.append(node7);
    return node7;
  }
  function chart(target, result) {
    const curve = result.curve, viewport = append2(target, "div");
    viewport.className = "qpcr-chart-viewport";
    viewport.tabIndex = 0;
    const svg = svgNode(viewport, "svg", { width: 760, height: 390, viewBox: "0 0 760 390", role: "img", "aria-label": "ELISA \u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u3001\u6807\u51C6\u5747\u503C\u70B9\u4E0E\u672A\u77E5\u6837\u672C\u4E0A\u677F\u6D53\u5EA6" });
    svgNode(svg, "title", {}, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + result.assay.name + " " + result.model.toUpperCase());
    svgNode(svg, "metadata", {}, JSON.stringify({ algorithm: result.algorithm, formula: result.formula, unit: result.unit, curve, samples: result.groups.filter((group) => group.dilution !== null) }));
    svgNode(svg, "rect", { width: 760, height: 390, fill: "#ffffff" });
    const minimum = Math.log10(curve.positive_min_concentration), maximum2 = Math.log10(curve.max_concentration), minY = Math.min(...curve.points.map((point) => Math.min(point.mean_od, point.fitted_od))), maxY = Math.max(...curve.points.map((point) => Math.max(point.mean_od, point.fitted_od))), range = maxY - minY;
    const xPosition = (value) => 100 + (Math.log10(value) - minimum) / (maximum2 - minimum) * 620, yPosition = (value) => 300 - (value - minY + range * 0.06) / (range * 1.12) * 240;
    const style = { "font-family": "Arial, Microsoft YaHei, sans-serif", "font-size": 12, fill: "#234335" };
    svgNode(svg, "text", { ...style, x: 100, y: 26, "font-size": 17 }, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + result.assay.name + " \xB7 " + result.model.toUpperCase());
    svgNode(svg, "text", { ...style, x: 100, y: 48 }, "\u5B9E\u5FC3\u70B9\uFF1D\u6807\u51C6\u6D53\u5EA6\u5747\u503C\uFF1B\u7A7A\u5FC3\u70B9\uFF1D\u8303\u56F4\u5185\u6837\u672C\uFF1B\u6A2A\u8F74\u4E3A\u4E0A\u677F\u6D53\u5EA6\uFF08\u672A\u4E58\u7A00\u91CA\u500D\u6570\uFF09");
    for (let tick = 0; tick <= 4; tick++) {
      const concentration = 10 ** (minimum + (maximum2 - minimum) * tick / 4), response = minY + range * tick / 4, position = yPosition(response);
      svgNode(svg, "line", { x1: 100, y1: position, x2: 720, y2: position, stroke: "#e1e8df" });
      svgNode(svg, "text", { ...style, x: 88, y: position + 4, "text-anchor": "end" }, String(Number(response.toPrecision(3))));
      svgNode(svg, "text", { ...style, x: xPosition(concentration), y: 324, "text-anchor": "middle" }, String(Number(concentration.toPrecision(3))));
    }
    const path = [];
    for (let index = 0; index <= 120; index++) {
      const concentration = 10 ** (minimum + (maximum2 - minimum) * index / 120), response = curve.A + (curve.D - curve.A) / (1 + (curve.C / concentration) ** curve.B) ** curve.G;
      path.push((index ? "L" : "M") + xPosition(concentration) + "," + yPosition(response));
    }
    svgNode(svg, "path", { d: path.join(" "), fill: "none", stroke: "#315d49", "stroke-width": 2, pathLength: 1 });
    for (const point of curve.points.filter((point2) => point2.concentration > 0)) {
      const circle = svgNode(svg, "circle", { cx: xPosition(point.concentration), cy: yPosition(point.mean_od), r: 4, fill: "#315d49" });
      svgNode(circle, "title", {}, "\u6807\u51C6 " + point.concentration + " " + result.unit + "\uFF1Bn=" + point.n + "\uFF1BOD=" + number2(point.mean_od));
    }
    for (const group of result.groups.filter((group2) => group2.curve_concentration >= curve.positive_min_concentration && group2.curve_concentration !== null)) {
      const circle = svgNode(svg, "circle", { cx: xPosition(group.curve_concentration), cy: yPosition(group.mean_od), r: 5, fill: "#ffffff", stroke: "#b77639", "stroke-width": 2 });
      svgNode(circle, "title", {}, group.sample_id + " \u4E0A\u677F\u6D53\u5EA6 " + number2(group.curve_concentration) + " " + result.unit);
    }
    svgNode(svg, "text", { ...style, x: 12, y: 58 }, "\u5904\u7406\u540E OD");
    svgNode(svg, "text", { ...style, x: 100, y: 353 }, "\u6807\u51C6\u6D53\u5EA6\uFF08" + result.unit + "\uFF09\uFF0Clog\u2081\u2080 \u6A2A\u8F74\uFF1B\u96F6\u6807\u51C6\u89C1\u8868\uFF0C\u4E0D\u653E\u5728\u5BF9\u6570\u8F74\u4E0A\u3002");
    svgNode(svg, "text", { ...style, x: 100, y: 376 }, "\u96F6\u6807\u51C6\u4E0E\u5BF9\u6570\u8F74\u663E\u793A\u8303\u56F4\u5916\u7684\u6837\u672C\u89C1\u8868\uFF1B\u4E0D\u8F93\u51FA\u663E\u8457\u6027\u6216\u5B9A\u91CF\u6709\u6548\u6027\u7ED3\u8BBA\u3002");
    mountChartInspection(viewport, [
      { name: "\u6807\u51C6\u5747\u503C\u70B9", mark: "standard" },
      { name: "\u6807\u51C6\u62DF\u5408\u66F2\u7EBF", mark: "fit" },
      { name: "\u672A\u77E5\u6837\u672C\u4E0A\u677F\u6D53\u5EA6", mark: "unknown" }
    ]);
    const button5 = append2(target, "button", "\u5BFC\u51FA\u6807\u51C6\u66F2\u7EBF SVG");
    button5.type = "button";
    button5.className = "button secondary";
    button5.onclick = () => saveBlob(new Blob([chartMarkup(svg)], { type: "image/svg+xml;charset=utf-8" }), "ColorLens-ELISA-" + result.assay.id + ".svg");
  }
  function renderElisaResult(target, result) {
    target.replaceChildren();
    target.classList.add("qpcr-output");
    append2(target, "h3", result.model.toUpperCase() + " \u6807\u51C6\u66F2\u7EBF\u4E0E\u672A\u77E5\u6D53\u5EA6");
    append2(target, "p", result.formula);
    append2(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}\u6D53\u5EA6\u5355\u4F4D\uFF1A${result.unit}\uFF1B\u65B9\u5411\uFF1A${result.curve_direction === "increasing" ? "\u968F\u6D53\u5EA6\u589E\u52A0\u800C\u5347\u9AD8" : "\u968F\u6D53\u5EA6\u589E\u52A0\u800C\u964D\u4F4E"}\uFF1B\u4E3B / \u53C2\u8003\u6CE2\u957F\uFF1A${result.wavelength} / ${result.reference_wavelength ?? "\u65E0"} nm\uFF1B\u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF1A${result.subtract_blank ? "\u5DF2\u6267\u884C\u4E00\u6B21" : "\u672A\u6267\u884C"}\u3002`);
    append2(target, "p", "\u6BCF\u4E2A\u6807\u51C6\u6D53\u5EA6\u7684\u5E73\u5747 OD \u7B49\u6743\u62DF\u5408\u3002\u5404\u6837\u672C\u5148\u5E73\u5747\u6280\u672F\u5B54 OD\uFF0C\u518D\u53CD\u7B97\u4E0A\u677F\u6D53\u5EA6\uFF0C\u6700\u540E\u4E58\u7528\u6237\u586B\u5199\u7684\u7A00\u91CA\u500D\u6570\uFF1B\u4E0D\u540C\u7A00\u91CA\u8BF7\u4F7F\u7528\u4E0D\u540C\u6837\u672C ID\u3002");
    chart(target, result);
    const curve = result.curve;
    table(target, ["A\uFF08\u5DE6\u7AEF\uFF09", "D\uFF08\u53F3\u7AEF\uFF09", "C\uFF08\u5C3A\u5EA6\uFF09", "B", "G", "R\xB2", "OD RMSE", "\u6807\u51C6\u6D53\u5EA6\u533A\u95F4"], [[curve.A, curve.D, curve.C, curve.B, curve.G, curve.r_squared, curve.rmse, `${curve.min_concentration}\u2013${curve.max_concentration} ${result.unit}`]]);
    const status = { within_standard_range: "\u6807\u51C6\u533A\u95F4\u5185\uFF08\u4E0D\u7B49\u4E8E\u5B9A\u91CF\u5408\u683C\uFF09", below_standard_range: "\u4F4E\u4E8E\u6807\u51C6\u533A\u95F4", above_standard_range: "\u9AD8\u4E8E\u6807\u51C6\u533A\u95F4", not_invertible: "\u65E0\u6CD5\u7A33\u5B9A\u53CD\u7B97" };
    append2(target, "h3", "\u6837\u672C\u4E0E\u5BF9\u7167\u7ED3\u679C");
    table(target, ["\u6837\u672C ID", "\u89D2\u8272", "\u6280\u672F\u5B54\u6570", "\u5E73\u5747 OD", "OD SD", "OD CV %", "\u7A00\u91CA\u500D\u6570", "\u4E0A\u677F\u6D53\u5EA6", "\u7A00\u91CA\u6362\u7B97\u6D53\u5EA6\uFF08" + result.unit + "\uFF09", "\u8303\u56F4\u63D0\u793A", "\u68C0\u67E5\u63D0\u793A"], result.groups.filter((group) => group.dilution !== null).map((group) => [group.sample_id, group.role === "control" ? "\u5BF9\u7167" : "\u6837\u672C", group.n, group.mean_od, group.sd, group.cv_percent, group.dilution, group.curve_concentration, group.concentration, status[group.range_status], group.warnings.join("\uFF1B")]));
    append2(target, "h3", "\u6807\u51C6\u54C1\u53CD\u7B97\u4E0E\u6B8B\u5DEE");
    table(target, ["\u5DF2\u77E5\u6D53\u5EA6", "\u6280\u672F\u5B54\u6570", "\u5E73\u5747 OD", "\u62DF\u5408 OD", "\u6B8B\u5DEE OD", "\u53CD\u7B97\u6D53\u5EA6", "\u53CD\u7B97 / \u5DF2\u77E5 %\uFF08\u975E\u5408\u683C\u5224\u5B9A\uFF09"], curve.points.map((point) => [point.concentration, point.n, point.mean_od, point.fitted_od, point.residual, point.back_calculated_concentration, point.recovery_percent]));
    const details = append2(target, "details");
    append2(details, "summary", "\u67E5\u770B\u5168\u90E8\u539F\u59CB\u8BFB\u6570\u4E0E\u6821\u6B63");
    table(details, ["\u6837\u672C", "\u89D2\u8272", "\u5B54\u4F4D", "\u539F\u59CB OD", "\u53C2\u8003 OD", "\u53C2\u8003\u6821\u6B63\u540E OD", "\u7A7A\u767D\u5904\u7406\u540E OD"], result.rows.map((row) => [row.sample_id, row.role, row.well, row.od, row.reference_od, row.reference_corrected, row.corrected_od]));
    for (const warning of result.warnings) append2(target, "p", warning);
    append2(target, "p", result.disclaimer);
  }
  function mountElisa() {
    const selector = document.createElement("section");
    selector.id = "elisa-selector";
    selector.className = "panel qpcr-workspace";
    selector.hidden = true;
    selector.innerHTML = '<h3>ELISA \u5206\u6790\u65B9\u5F0F</h3><label>\u9009\u62E9\u7528\u9014<select id="elisa-mode"><option value="od">\u4EC5\u6574\u7406 OD \u4E0E\u6280\u672F\u91CD\u590D\uFF08\u539F\u529F\u80FD\uFF09</option><option value="curve">\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u5B9A\u91CF \xB7 4PL / 5PL</option></select></label><p>\u66F2\u7EBF\u5B9A\u91CF\u9700\u8981\u5B9E\u9645\u6807\u51C6\u54C1\u3001\u660E\u786E\u7684\u6D53\u5EA6\u5355\u4F4D\u548C\u6837\u672C\u7A00\u91CA\u500D\u6570\uFF1B\u4E0D\u80FD\u7528\u7167\u7247\u4EE3\u66FF\u4EEA\u5668 OD\u3002</p>';
    const panel = document.createElement("section");
    panel.id = "elisa-workspace";
    panel.className = "panel qpcr-workspace";
    panel.hidden = true;
    panel.innerHTML = '<h2>ELISA \xB7 \u4ECE\u672C\u6279\u6B21\u6807\u51C6\u54C1\u8BA1\u7B97\u6D53\u5EA6</h2><p class="cloud-warning">4PL \u81F3\u5C11 6 \u4E2A\u4E0D\u540C\u6D53\u5EA6\uFF0C5PL \u81F3\u5C11 8 \u4E2A\uFF0C\u5176\u4E2D\u81F3\u591A\u4E00\u4E2A\u4E3A 0\u3002blank \u4E0D\u81EA\u52A8\u5F53\u4F5C\u96F6\u6807\u51C6\u3002\u53EA\u5728\u6807\u51C6\u533A\u95F4\u5185\u53CD\u7B97\uFF0C\u4E0D\u81EA\u52A8\u5916\u63A8\u6216\u628A\u7F3A\u5931\u7ED3\u679C\u586B\u4E3A 0\uFF1B\u4E0D\u662F\u8BD5\u5242\u76D2\u6709\u6548\u6027\u6216\u4E34\u5E8A\u5224\u5B9A\u3002</p><div class="qpcr-fields"><label>\u62DF\u5408\u6A21\u578B<select id="elisa-model"><option value="4pl">4PL \xB7 \u5BF9\u79F0\u66F2\u7EBF</option><option value="5pl">5PL \xB7 \u542B\u975E\u5BF9\u79F0\u53C2\u6570</option></select></label><label>\u54CD\u5E94\u65B9\u5411<select id="elisa-curve-direction"><option value="increasing">\u6D53\u5EA6\u589E\u52A0\uFF0COD \u5347\u9AD8</option><option value="decreasing">\u6D53\u5EA6\u589E\u52A0\uFF0COD \u964D\u4F4E</option></select></label><label>\u6807\u51C6\u54C1\u4E0E\u7ED3\u679C\u6D53\u5EA6\u5355\u4F4D<input id="elisa-unit" maxlength="40" placeholder="\u4F8B\u5982 pg/mL\uFF0C\u5FC5\u987B\u4E0E\u6807\u51C6\u54C1\u4E00\u81F4"></label><label>\u4E3B\u6CE2\u957F nm<input id="elisa-wavelength" type="number" min="200" max="1000" value="450"></label><label>\u53C2\u8003\u6CE2\u957F nm\uFF08\u65E0\u53C2\u8003\u5219\u7559\u7A7A\uFF09<input id="elisa-reference-wavelength" type="number" min="200" max="1000"></label></div><label class="cloud-consent"><input id="elisa-subtract" type="checkbox">\u672C\u8F6F\u4EF6\u7EDF\u4E00\u6263\u9664\u672C\u6279\u6B21 blank \u5E73\u5747\u503C\uFF08\u4EC5\u5728\u6B64\u524D\u672A\u6263\u7A7A\u767D\u65F6\u9009\u62E9\uFF09</label><label>CSV / TSV / Excel \u7C98\u8D34\u8868\u683C<textarea id="elisa-csv" rows="10" maxlength="200000" spellcheck="false" placeholder="sample_id,role,od,standard_concentration,dilution"></textarea></label><p>\u5FC5\u9700\u5217\uFF1Asample_id,role,od,standard_concentration,dilution\uFF1B\u53EF\u9009 well,reference_od\u3002role \u4F7F\u7528 standard / blank / sample / control\u3002\u6807\u51C6\u54C1\u586B\u5DF2\u77E5\u6D53\u5EA6\uFF1Bsample / control \u5FC5\u987B\u586B\u7A00\u91CA\u500D\u6570\uFF0C\u672A\u7A00\u91CA\u586B 1\u3002\u540C ID \u4E3A\u6280\u672F\u5B54\uFF0C\u4E0D\u662F\u72EC\u7ACB\u751F\u7269\u91CD\u590D\u3002\u4E0D\u540C\u677F\u6B21 / \u6279\u6B21\u987B\u5206\u5F00\u8BA1\u7B97\u3002</p><div class="cloud-actions"><button id="elisa-import" class="button secondary" data-optic="import">\u5BFC\u5165 CSV / TSV</button><button id="elisa-demo" class="button secondary">\u8F7D\u5165\u6A21\u62DF\u6570\u636E</button><button id="elisa-clear" class="button secondary">\u6E05\u7A7A\u5E76\u5F00\u59CB\u65B0\u6570\u636E</button><span id="elisa-filename">\u4E5F\u53EF\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u6570\u636E</span></div><label class="cloud-consent"><input id="elisa-assumptions" type="checkbox">\u6211\u786E\u8BA4\u6A21\u578B\u3001\u5355\u4F4D\u3001\u6CE2\u957F\u3001\u6807\u51C6\u54C1\u4E0E\u7A00\u91CA\u6765\u81EA\u5B9E\u9645\u65B9\u6848\uFF0C\u5DF2\u6838\u5BF9\u662F\u5426\u6263\u8FC7\u53C2\u8003 / \u7A7A\u767D\uFF1B\u7406\u89E3\u672C\u8F6F\u4EF6\u672A\u9A8C\u8BC1\u8BD5\u5242\u76D2\u3001\u5B9A\u91CF\u9650\u6216\u5B9E\u9A8C\u6709\u6548\u6027\u3002</label><label class="cloud-consent"><input id="elisa-simulated" type="checkbox">\u8FD9\u662F\u6A21\u62DF / \u6F14\u793A\u6570\u636E</label><div class="cloud-actions"><button id="elisa-calculate" class="button primary" data-optic="graph">\u8BA1\u7B97\u6807\u51C6\u66F2\u7EBF\u4E0E\u6D53\u5EA6</button><button id="elisa-save" class="button secondary" data-optic="write">\u4FDD\u5B58 ELISA \u5206\u6790\u5FEB\u7167</button></div><p id="elisa-status" class="cloud-status" role="status" aria-live="polite"></p><div id="elisa-result"></div><input id="elisa-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" hidden>';
    document.getElementById("instrument-workspace").before(selector);
    selector.after(panel);
    const insert = append2(element3("save").parentElement, "button", "\u5C06\u5DF2\u4FDD\u5B58\u7ED3\u679C\u6458\u8981\u8FFD\u52A0\u5230\u539F\u5B9E\u9A8C");
    insert.id = "elisa-insert";
    insert.type = "button";
    insert.className = "button secondary";
    insert.disabled = true;
    let previousAssay = state.assayId, filename = "pasted-elisa.csv", simulatedLocked = false, lastSaved = null;
    const resultActions = document.createElement("div");
    resultActions.className = "result-actions";
    resultActions.append(element3("save"), insert);
    element3("result").after(resultActions);
    const active = () => elisaAssays.includes(state.assayId) && element3("mode").value === "curve" && state.path === "instrument";
    const hasInput = (realOnly = false) => (!realOnly || !element3("simulated").checked) && Boolean(element3("csv").value.trim());
    function invalidate() {
      state.instrumentResult = null;
      lastSaved = null;
      insert.disabled = true;
      resultActions.hidden = true;
      element3("result").replaceChildren();
      element3("status").textContent = "\u8F93\u5165\u5DF2\u66F4\u6539\uFF0C\u8BF7\u91CD\u65B0\u8BA1\u7B97\uFF1B\u539F\u5FEB\u7167\u4E0D\u4F1A\u8986\u76D6\u3002";
    }
    function clear() {
      for (const id of ["csv", "unit", "reference-wavelength"]) element3(id).value = "";
      element3("subtract").checked = false;
      element3("simulated").checked = false;
      element3("assumptions").checked = false;
      simulatedLocked = false;
      filename = "pasted-elisa.csv";
      element3("filename").textContent = "\u4E5F\u53EF\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u6570\u636E";
      invalidate();
    }
    function sync() {
      const eligible = elisaAssays.includes(state.assayId) && state.path === "instrument";
      selector.hidden = !eligible;
      panel.hidden = !active();
      if (previousAssay !== state.assayId) {
        previousAssay = state.assayId;
        clear();
      }
      document.getElementById("instrument-workspace").hidden = state.path !== "instrument" || state.assayId === "qpcr" || active();
      for (const input of [...panel.querySelectorAll("input,textarea,select,button"), element3("mode")]) input.disabled = state.busy;
      element3("simulated").disabled = state.busy || simulatedLocked;
      insert.disabled = state.busy || !lastSaved;
      resultActions.hidden = state.instrumentResult?.measurement !== "elisa";
      insert.hidden = !lastSaved;
    }
    function payload() {
      return { assay_id: state.assayId, quantification: "elisa", model: element3("model").value, curve_direction: element3("curve-direction").value, unit: element3("unit").value.trim(), csv: element3("csv").value, wavelength: element3("wavelength").value, reference_wavelength: element3("reference-wavelength").value || null, subtract_blank: element3("subtract").checked, assumptions_confirmed: element3("assumptions").checked, simulated: element3("simulated").checked, filename, experiment: experiment(), mode: state.mode, ...window.ColorLensNotebook.analysisLink() };
    }
    async function calculate() {
      if (state.busy) return;
      setBusy(true, "\u62DF\u5408 ELISA\u2026");
      element3("status").textContent = "\u6B63\u5728\u62DF\u5408\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u2026";
      try {
        state.instrumentResult = await api("/api/instrument/analyze", payload());
        renderElisaResult(element3("result"), state.instrumentResult);
        showArrival(element3("result"));
        element3("status").textContent = "\u8BA1\u7B97\u5B8C\u6210 \xB7 \u5C1A\u672A\u4FDD\u5B58 \xB7 \u8303\u56F4\u5916\u6D53\u5EA6\u7559\u7A7A\u3002";
      } catch (error) {
        invalidate();
        element3("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    async function save() {
      if (state.busy) return;
      if (state.instrumentResult?.measurement !== "elisa") {
        element3("status").textContent = "\u8BF7\u5148\u8BA1\u7B97\u5F53\u524D ELISA \u8F93\u5165\u3002";
        return;
      }
      try {
        await window.ColorLensNotebook.prepareAnalysis();
      } catch (error) {
        element3("status").textContent = error.message;
        return;
      }
      setBusy(true, "\u4FDD\u5B58 ELISA\u2026");
      try {
        const saved = await api("/api/instrument/export", payload());
        await window.ColorLensNotebook.analysisSaved(saved);
        lastSaved = saved;
        state.savedId = saved.id;
        element3("status").textContent = "\u5DF2\u4FDD\u5B58\u539F\u59CB\u8BFB\u6570\u3001\u6807\u51C6\u66F2\u7EBF\u3001\u7A00\u91CA\u53C2\u6570\u548C\u7ED3\u679C\uFF1B\u53EF\u5728\u201C\u5206\u6790\u5FEB\u7167\u201D\u5728\u7EBF\u67E5\u770B\uFF0C\u65E0\u9700\u4E0B\u8F7D\u3002";
        toast("ELISA \u5206\u6790\u5FEB\u7167\u5DF2\u4FDD\u5B58\u3002");
      } catch (error) {
        element3("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    insert.onclick = async () => {
      if (state.busy || !lastSaved) return;
      const saved = lastSaved;
      let cancelled = false;
      setBusy(true, "\u8FFD\u52A0\u7ED3\u679C\u6458\u8981\u2026");
      try {
        await window.ColorLensNotebook.flush();
        const record = await api("/api/restore", { id: saved.id }), entry = await api("/api/notebook/entry/" + saved.entry_id), result = record.result;
        if (entry.data.results.includes(saved.id)) throw new Error("\u6B64\u5FEB\u7167\u6458\u8981\u5DF2\u5728\u539F\u5B9E\u9A8C\u7ED3\u679C\u4E2D\uFF0C\u4E0D\u91CD\u590D\u8FFD\u52A0\u3002");
        if (entry.data.status !== "draft") throw new Error("\u539F\u5B9E\u9A8C\u5DF2\u5B8C\u6210\uFF0C\u8BF7\u5148\u6062\u590D\u7F16\u8F91\uFF1B\u672C\u64CD\u4F5C\u4E0D\u4F1A\u7ED5\u8FC7\u8BB0\u5F55\u9501\u5B9A\u3002");
        const route = location.hash;
        if (!await window.ColorLensNotebook.confirmAction(
          "\u8FFD\u52A0\u7ED3\u679C\u6458\u8981",
          "\u5C06\u5DF2\u4FDD\u5B58\u7684\u6458\u8981\u8FFD\u52A0\u5230\u201C" + entry.data.title + "\u201D\u7684\u7ED3\u679C\u680F\u76EE\uFF0C\u4FDD\u7559\u539F\u6709\u6587\u5B57\u3002"
        )) {
          cancelled = true;
          return;
        }
        if (location.hash !== route || lastSaved !== saved) return;
        const samples = result.groups.filter((group) => group.dilution !== null), lines = [`${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}ELISA ${result.model.toUpperCase()} \xB7 ${result.assay.name}`, `\u6765\u6E90\uFF1A\u5206\u6790\u5FEB\u7167 ${saved.id}\uFF1B${record.created_at}\uFF1B${result.algorithm}`, `\u6807\u51C6\u533A\u95F4 ${result.curve.min_concentration}\u2013${result.curve.max_concentration} ${result.unit}\uFF1BR\xB2=${number2(result.curve.r_squared)}\uFF1B\u7B49\u6743\u6D53\u5EA6\u5747\u503C\u62DF\u5408\uFF1B\u5148\u5E73\u5747 OD \u518D\u53CD\u7B97\u3002`, ...samples.slice(0, 20).map((group) => `${group.sample_id}\uFF1A\u5E73\u5747 OD=${number2(group.mean_od)}\uFF1B\u7A00\u91CA=${group.dilution}\uFF1B\u4E0A\u677F\u6D53\u5EA6=${number2(group.curve_concentration)}\uFF1B\u7A00\u91CA\u6362\u7B97\u6D53\u5EA6=${number2(group.concentration)} ${result.unit}\uFF1B${group.range_status}`), ...samples.length > 20 ? ["\u4EC5\u5217\u524D 20 \u4E2A\u6837\u672C\uFF0C\u5B8C\u6574\u7ED3\u679C\u89C1\u539F\u5FEB\u7167\u3002"] : [], "\u8303\u56F4\u5916\u6D53\u5EA6\u7559\u7A7A\uFF0C\u4E0D\u662F\u96F6\uFF1B\u6807\u51C6\u533A\u95F4\u4E0D\u662F\u5B9A\u91CF\u9650\uFF0C\u672A\u63D0\u4F9B\u663E\u8457\u6027\u6216\u5B9E\u9A8C\u6709\u6548\u6027\u7ED3\u8BBA\u3002"];
        const results = [entry.data.results, lines.join("\n")].filter(Boolean).join("\n\n");
        if (results.length > 4e4) throw new Error("\u7ED3\u679C\u680F\u76EE\u5BB9\u91CF\u4E0D\u8DB3\uFF0C\u672A\u8986\u76D6\u539F\u6587\u3002\u8BF7\u4FDD\u7559\u5FEB\u7167\u6216\u624B\u52A8\u6574\u7406\u3002");
        await api("/api/notebook/save", { id: entry.id, revision: entry.revision, data: { ...entry.data, results } });
        await window.ColorLensNotebook.openEntry(entry.id);
        toast("\u5DF2\u8FFD\u52A0\u5E26\u6765\u6E90\u7684\u7ED3\u679C\u6458\u8981\uFF0C\u539F\u7ED3\u679C\u4FDD\u7559\u3002");
      } catch (error) {
        element3("status").textContent = error.message;
        toast(error.message, true);
      } finally {
        setBusy(false);
        if (cancelled) insert.focus({ preventScroll: true });
      }
    };
    function loadCsv(raw, name, simulated) {
      clear();
      element3("csv").value = raw;
      filename = name;
      element3("filename").textContent = name;
      simulatedLocked = Boolean(simulated);
      element3("simulated").checked = simulatedLocked;
      sync();
      element3("status").textContent = "\u8BF7\u586B\u5199\u5355\u4F4D\u3001\u68C0\u67E5\u6807\u51C6\u54C1\u4E0E\u7A00\u91CA\u5217\uFF0C\u786E\u8BA4\u6821\u6B63\u548C\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002";
    }
    element3("mode").onchange = () => {
      invalidate();
      window.ColorLensMethods.renderPath();
    };
    panel.addEventListener("input", (event) => {
      if (event.target.matches("input,textarea,select")) invalidate();
    });
    for (const id of ["model", "curve-direction", "unit", "wavelength", "reference-wavelength", "subtract"]) element3(id).addEventListener("change", () => {
      element3("assumptions").checked = false;
    });
    element3("calculate").onclick = calculate;
    element3("save").onclick = save;
    element3("clear").onclick = async () => {
      const route = location.hash, assay = state.assayId;
      if (await window.ColorLensNotebook.confirmAction("\u6E05\u7A7A ELISA \u8F93\u5165", "\u6E05\u7A7A\u672C\u9875\u8BFB\u6570\u4E0E\u53C2\u6570\u540E\u53EF\u4EE5\u5F00\u59CB\u4E00\u4EFD\u65B0\u6570\u636E\u3002\u5DF2\u4FDD\u5B58\u7684\u66F2\u7EBF\u548C\u7ED3\u679C\u4ECD\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u67E5\u770B\u3002") && location.hash === route && state.assayId === assay && active() && !state.busy) {
        clear();
        sync();
      }
    };
    element3("import").onclick = () => element3("file").click();
    element3("file").onchange = async () => {
      try {
        const file = element3("file").files[0];
        if (!file) return;
        if (file.size > 2e5) throw new Error("\u8BF7\u9009\u62E9 200 KB \u4EE5\u5185\u3001\u6700\u591A 512 \u6761\u8BFB\u6570\u7684\u6587\u4EF6\u3002");
        const bytes = await file.arrayBuffer();
        let raw;
        try {
          raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          raw = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
        }
        loadCsv(raw, file.name, simulatedLocked || element3("simulated").checked);
      } catch (error) {
        element3("status").textContent = error.message;
      } finally {
        element3("file").value = "";
      }
    };
    function apply(input) {
      for (const [id, key2] of [["csv", "csv"], ["model", "model"], ["curve-direction", "curve_direction"], ["unit", "unit"], ["wavelength", "wavelength"], ["reference-wavelength", "reference_wavelength"]]) element3(id).value = input[key2] ?? "";
      element3("subtract").checked = input.subtract_blank;
      simulatedLocked = input.simulated;
      element3("simulated").checked = input.simulated;
      element3("assumptions").checked = input.assumptions_confirmed;
      filename = input.filename || "restored-elisa.csv";
      element3("filename").textContent = filename;
      sync();
    }
    element3("demo").onclick = async () => {
      if (state.busy) return;
      setBusy(true, "\u8F7D\u5165\u6A21\u62DF\u6570\u636E\u2026");
      try {
        const input = await api("/api/instrument/demo", { assay_id: state.assayId, quantification: "elisa" });
        apply(input);
        invalidate();
        element3("status").textContent = "\u6A21\u62DF\u6570\u636E\uFF1ASample-A \u4E0A\u677F\u6D53\u5EA6 25 pg/mL\uFF0C\u7A00\u91CA 4 \u500D\u540E\u4E3A 100 pg/mL\uFF1BToo-high \u5E94\u7559\u7A7A\u3002\u8BF7\u5148\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u3002";
      } catch (error) {
        element3("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    };
    async function restore(record) {
      element3("mode").value = "curve";
      previousAssay = state.assayId;
      apply(record.instrument_input);
      for (const [key2, value] of Object.entries(record.experiment)) {
        const input = document.getElementById("experiment-" + key2.replaceAll("_", "-"));
        if (input) input.value = value;
      }
      document.getElementById("shared-experiment-name").value = record.experiment.name || "";
      state.instrumentResult = await api("/api/instrument/analyze", payload());
      renderElisaResult(element3("result"), state.instrumentResult);
      element3("status").textContent = "\u5DF2\u6309\u4FDD\u5B58\u7684\u8BFB\u6570\u4E0E\u6A21\u578B\u91CD\u65B0\u8BA1\u7B97\uFF0C\u539F\u5FEB\u7167\u6CA1\u6709\u88AB\u8986\u76D6\u3002";
    }
    sync();
    return { active, sync, save, restore, loadCsv, hasInput };
  }

  // web/analysis-view.mjs
  var format2 = (value) => value === null || value === void 0 ? "\u2014" : Array.isArray(value) ? value.map(format2).join(" / ") : typeof value === "number" ? String(Number(value.toFixed(5))) : String(value);
  function appendText(target, tag3, value) {
    const node7 = document.createElement(tag3);
    node7.textContent = value;
    target.append(node7);
    return node7;
  }
  function savedImage(target, side, image) {
    const profile = image.color_management?.label || "\u5386\u53F2\u5FEB\u7167\u672A\u8BB0\u5F55\u8272\u5F69\u8F6C\u6362\u72B6\u6001\uFF0C\u9700\u590D\u6838";
    appendText(target, "p", `${side} ${image.filename} \xB7 ${image.width} \xD7 ${image.height} px \xB7 ${profile} \xB7 SHA-256 ${image.sha256}`);
  }
  function table2(target, headings, rows2) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const grid = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody"), header = document.createElement("tr");
    for (const heading of headings) {
      const cell = appendText(header, "th", heading);
      cell.scope = "col";
    }
    head.append(header);
    for (const values of rows2) {
      const row = document.createElement("tr");
      for (const value of values) appendText(row, "td", format2(value));
      body.append(row);
    }
    grid.append(head, body);
    scroll.append(grid);
    target.append(scroll);
  }
  function renderSnapshot(target, record) {
    const result = record.result;
    appendText(target, "h3", record.experiment.name || "\u672A\u547D\u540D\u5B9E\u9A8C");
    appendText(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}${result.assay.name} \xB7 ${record.created_at} \xB7 ${result.algorithm}`);
    const metadata = document.createElement("dl");
    metadata.className = "analysis-snapshot-meta";
    const labels2 = { date: "\u5B9E\u9A8C\u65E5\u671F", operator: "\u64CD\u4F5C\u8005", manufacturer: "\u5382\u5BB6", catalog_number: "\u8D27\u53F7", species: "\u7269\u79CD", lot: "\u6279\u53F7", protocol_version: "\u8BF4\u660E\u4E66\u7248\u672C", device: "\u8BBE\u5907", lighting: "\u5149\u7167", reaction_time: "\u53CD\u5E94\u65F6\u95F4", notes: "\u5907\u6CE8" };
    for (const [key2, label] of Object.entries(labels2)) if (record.experiment[key2]) {
      appendText(metadata, "dt", label);
      appendText(metadata, "dd", record.experiment[key2]);
    }
    target.append(metadata);
    if (result.measurement === "qpcr") {
      const section = document.createElement("section");
      target.append(section);
      renderQpcrResult(section, result);
      return;
    }
    if (result.measurement === "elisa") {
      const section = document.createElement("section");
      target.append(section);
      renderElisaResult(section, result);
      return;
    }
    if (record.analysis_type === "instrument") {
      appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u91CD\u590D\u5B54\u7EDF\u8BA1");
      appendText(target, "p", `\u4E3B\u6CE2\u957F ${result.wavelength} nm \xB7 \u53C2\u8003\u6CE2\u957F ${format2(result.reference_wavelength)} nm \xB7 \u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF1A${result.subtract_blank ? "\u5DF2\u6267\u884C\u4E00\u6B21" : "\u672A\u6267\u884C"}`);
      table2(target, ["\u6837\u672C", "\u89D2\u8272", "\u5B54\u6570 n", "\u5E73\u5747 OD", "\u6837\u672C SD", "CV %", "\u5DF2\u77E5\u6807\u51C6\u6D53\u5EA6", "\u68C0\u67E5\u63D0\u793A"], result.groups.map((group) => [group.sample_id, group.role, group.n, group.mean_od, group.sd, group.cv_percent, group.standard_concentration, group.warnings.join("\uFF1B")]));
      const details = document.createElement("details");
      appendText(details, "summary", "\u67E5\u770B\u5DF2\u4FDD\u5B58\u7684\u9010\u5B54\u8BFB\u6570");
      table2(details, ["\u6837\u672C", "\u5B54\u4F4D", "\u539F\u59CB OD", "\u53C2\u8003 OD", "\u53C2\u8003\u6821\u6B63\u540E OD", "\u5904\u7406\u540E OD"], result.rows.map((row) => [row.sample_id, row.well, row.od, row.reference_od, row.reference_corrected, row.corrected_od]));
      target.append(details);
      if (record.instrument_input.unit) appendText(target, "p", "\u5DF2\u77E5\u6807\u51C6\u6D53\u5EA6\u5355\u4F4D\uFF1A" + record.instrument_input.unit);
    } else {
      appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u7167\u7247\u989C\u8272\u7ED3\u679C");
      savedImage(target, "\u539F\u56FE", result.image);
      table2(target, ["\u533A\u57DF", "\u72B6\u6001", "RGB", "HSV", "Lab", "\u5BF9\u7167 \u0394E\u2080\u2080", "\u68C0\u67E5\u63D0\u793A"], result.results.map((row) => [row.label, { ok: "\u53EF\u7528", caution: "\u9700\u590D\u6838", invalid: "\u4E0D\u53EF\u7528" }[row.status] || row.status, row.rgb, row.hsv, row.lab, row.delta_e, row.warnings.join("\uFF1B")]));
      const details = document.createElement("details");
      appendText(details, "summary", "\u67E5\u770B\u4FDD\u5B58\u7684\u8272\u5DEE\u77E9\u9635\u4E0E\u6D4B\u91CF\u53C2\u6570");
      table2(details, ["\u0394E\u2080\u2080", ...result.results.map((row) => row.label)], result.matrix.map((row, index) => [result.results[index].label, ...row]));
      appendText(details, "pre", JSON.stringify({ parameters: result.parameters, control_id: result.control_id, rois: result.rois }, null, 2));
      target.append(details);
      if (result.closest) appendText(target, "p", `\u6700\u63A5\u8FD1\u7684\u4E24\u7EC4\uFF1A${result.closest.labels.join(" / ")} \xB7 \u0394E\u2080\u2080 ${format2(result.closest.delta_e)}`);
      if (record.photo_input?.sample_setup) {
        appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u6837\u672C\u8BBE\u7F6E");
        table2(target, ["\u6837\u672C\u7F16\u53F7", "\u6837\u672C", "\u5206\u7EC4", "\u6D4B\u91CF\u72B6\u6001", "\u9009\u533A", "\u5907\u6CE8"], record.photo_input.sample_setup.map((sample) => [
          sample.id,
          sample.name,
          sample.group || "\u2014",
          sample.included ? "\u53C2\u4E0E\u6D4B\u91CF" : "\u5DF2\u6392\u9664",
          sample.roi_ids.join(" / "),
          sample.notes
        ]));
      }
      if (result.comparison) {
        const pair = result.comparison;
        const reference = pair.reference_image;
        appendText(target, "h3", "\u53CC\u56FE\u914D\u51C6\u4E0E\u6837\u672C\u6BD4\u5BF9");
        savedImage(target, "\u53C2\u8003\u56FE", reference);
        appendText(target, "p", `\u53C2\u8003\u56FE ${pair.reference_simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u7167\u7247"} \xB7 \u5BF9\u7167\u56FE ${pair.primary_simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u7167\u7247"} \xB7 \u6821\u9A8C\u70B9\u8BEF\u5DEE ${format2(pair.reference_error)} px\uFF08\u5DE6\uFF09 / ${format2(pair.primary_error)} px\uFF08\u53F3\uFF09`);
        table2(target, ["\u6837\u672C", "\u53C2\u8003\u56FE Lab", "\u5BF9\u7167\u56FE Lab", "\u8DE8\u56FE \u0394E\u2080\u2080"], pair.pairs.map((match, index) => [
          result.results[index].label,
          pair.reference_rows[index].lab,
          result.results[index].lab,
          match.delta_e
        ]));
      }
    }
    for (const warning of result.warnings || []) appendText(target, "p", warning);
    if (result.provenance) appendText(target, "p", result.provenance);
    appendText(target, "p", result.disclaimer);
  }
  function mountAnalysisView() {
    const view2 = document.createElement("section");
    view2.id = "analysis-record-view";
    view2.className = "workspace-page";
    view2.hidden = true;
    view2.tabIndex = -1;
    view2.setAttribute("aria-labelledby", "analysis-view-title");
    view2.innerHTML = '<div class="dialog-header"><h1 id="analysis-view-title">\u5728\u7EBF\u67E5\u770B\u5206\u6790\u8BB0\u5F55</h1><a id="analysis-view-back" class="button secondary" href="#snapshots">\u8FD4\u56DE\u5FEB\u7167\u5217\u8868</a></div><p class="cloud-warning">\u9ED8\u8BA4\u53EA\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\uFF0C\u4E0D\u4E0B\u8F7D ZIP\u3001\u4E0D\u81EA\u52A8\u52A0\u8F7D\u539F\u56FE\uFF0C\u4E5F\u4E0D\u91CD\u65B0\u8BA1\u7B97\u3002\u9700\u8981\u68C0\u67E5\u539F\u59CB\u6570\u636E\u65F6\u518D\u9009\u62E9\u201C\u8F7D\u5165\u5DE5\u5177\u590D\u6838\u201D\uFF1B\u4FDD\u5B58\u7684\u539F\u5FEB\u7167\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002</p><p id="analysis-view-status" class="cloud-status" role="status" aria-live="polite"></p><div id="analysis-view-content" class="analysis-snapshot"></div><div class="cloud-actions"><button id="analysis-view-review" class="button secondary" disabled>\u8F7D\u5165\u5DE5\u5177\u590D\u6838</button><button id="analysis-view-download" class="button secondary" disabled>\u4E0B\u8F7D ZIP\uFF08\u53EF\u9009\uFF09</button></div>';
    document.querySelector("main").append(view2);
    const ai = document.createElement("a");
    ai.id = "analysis-view-ai";
    ai.className = "button primary";
    ai.textContent = "\u7528 DeepSeek AI \u89E3\u8BFB";
    ai.hidden = true;
    view2.querySelector(".cloud-actions").prepend(ai);
    const content = view2.querySelector("#analysis-view-content"), status = view2.querySelector("#analysis-view-status"), review = view2.querySelector("#analysis-view-review"), download2 = view2.querySelector("#analysis-view-download");
    let current = null, sequence = 0;
    const clear = () => {
      sequence++;
      current = null;
      content.replaceChildren();
      status.textContent = "";
      review.disabled = true;
      download2.disabled = true;
      ai.hidden = true;
      ai.removeAttribute("href");
    };
    review.onclick = async () => {
      const record = current;
      if (!record) return;
      try {
        await window.ColorLensNotebook.reviewAnalysis(record.id, record.entry_id, record.result);
      } catch (error) {
        toast(error.message, true);
      }
    };
    download2.onclick = async () => {
      if (!current || download2.disabled) return;
      const id = current.id;
      download2.disabled = true;
      status.textContent = "\u6B63\u5728\u6309\u4F60\u7684\u9009\u62E9\u6821\u9A8C\u5E76\u5BFC\u51FA ZIP\u2026";
      try {
        await downloadAnalysis(id);
        if (current?.id === id) status.textContent = "ZIP \u5DF2\u4EA4\u7ED9\u6D4F\u89C8\u5668\u4E0B\u8F7D\uFF0C\u8BF7\u786E\u8BA4\u4FDD\u5B58\u5B8C\u6210\u3002";
      } catch (error) {
        if (current?.id === id) status.textContent = error.message;
      } finally {
        if (current?.id === id) download2.disabled = false;
      }
    };
    const open = async (id) => {
      const ticket = ++sequence;
      current = null;
      content.replaceChildren();
      review.disabled = true;
      download2.disabled = true;
      ai.hidden = true;
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7ED3\u679C\uFF0C\u4E0D\u4E0B\u8F7D\u539F\u4EF6\u2026";
      try {
        await window.ColorLensNotebook.flush();
        const record = await request("/api/restore", { id });
        if (ticket !== sequence || view2.hidden) return;
        renderSnapshot(content, record);
        current = record;
        review.disabled = false;
        download2.disabled = false;
        ai.href = "#ai/" + record.entry_id + "/" + record.id;
        ai.hidden = false;
        status.textContent = record.analysis_type === "photo" ? "\u4E91\u7AEF\u5FEB\u7167\u5B8C\u6574\u6027\u6821\u9A8C\u901A\u8FC7 \xB7 \u53EA\u8BFB\u67E5\u770B \xB7 \u672A\u81EA\u52A8\u52A0\u8F7D\u539F\u56FE" : "\u4E91\u7AEF\u5FEB\u7167\u5B8C\u6574\u6027\u6821\u9A8C\u901A\u8FC7 \xB7 \u53EA\u8BFB\u67E5\u770B \xB7 \u672A\u91CD\u65B0\u8BA1\u7B97";
      } catch (error) {
        if (ticket === sequence && !view2.hidden) {
          content.replaceChildren();
          status.textContent = error.message;
        }
      }
    };
    return { open, clear };
  }

  // web/snapshot-library.mjs
  var types = { photo: "\u56FE\u50CF\u663E\u8272", comparison: "\u53CC\u56FE\u663E\u8272\u5BF9\u6BD4", instrument: "\u4EEA\u5668\u8BFB\u6570", qpcr: "qPCR / RT-qPCR", elisa: "ELISA \u5B9A\u91CF" };
  var timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai" });
  var dateFormat = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Shanghai" });
  function make(tag3, text2, className) {
    const node7 = document.createElement(tag3);
    if (text2) node7.textContent = text2;
    if (className) node7.className = className;
    return node7;
  }
  var category = (record) => record.comparison ? "comparison" : record.measurement || record.analysis_type;
  function mountSnapshotLibrary() {
    const page = document.getElementById("records-dialog"), list = document.getElementById("records-list");
    const placeholder = document.getElementById("workspace-loading-rows");
    const tools = make("div", null, "snapshot-library-controls");
    tools.innerHTML = '<label>\u641C\u7D22\u5206\u6790\u5FEB\u7167<input type="search" id="snapshot-search" maxlength="120" placeholder="\u5B9E\u9A8C\u3001\u6587\u4EF6\u540D\u6216\u8BB0\u5F55\u7F16\u53F7"></label><label>\u5206\u6790\u7C7B\u578B<select id="snapshot-type"><option value="">\u5168\u90E8</option></select></label><button type="button" id="snapshot-compare" class="button primary" disabled data-optic="graph">\u5BF9\u6BD4\u5FEB\u7167 (0/2)</button>';
    const search = tools.querySelector("input"), type = tools.querySelector("select"), compare = tools.querySelector("button");
    for (const [key2, label] of Object.entries(types)) type.add(new Option(label, key2));
    const status = make("p", null, "cloud-status");
    status.setAttribute("role", "status");
    const comparison = make("section", null, "snapshot-comparison");
    comparison.hidden = true;
    comparison.setAttribute("aria-labelledby", "snapshot-compare-heading");
    const compareHeading = make("h2", "\u5FEB\u7167\u5BF9\u6BD4");
    compareHeading.id = "snapshot-compare-heading";
    compareHeading.tabIndex = -1;
    const closeComparison = make("button", "\u6536\u8D77\u5BF9\u6BD4", "button secondary");
    closeComparison.type = "button";
    const compareHeader = make("div", null, "dialog-header");
    compareHeader.append(compareHeading, closeComparison);
    const compareBody = make("div", null, "snapshot-comparison-grid");
    const compareStatus = make("p", null, "cloud-status");
    compareStatus.setAttribute("role", "status");
    comparison.append(compareHeader, compareStatus, compareBody);
    list.before(tools, status, comparison);
    list.classList.add("snapshot-timeline");
    let records = [], sequence = 0, compareSequence = 0;
    const chosen = /* @__PURE__ */ new Set();
    function resetComparison() {
      compareSequence++;
      comparison.hidden = true;
      compareBody.replaceChildren();
      compareBody.removeAttribute("aria-busy");
      compareStatus.textContent = "";
      compare.disabled = chosen.size !== 2;
      compare.textContent = `\u5BF9\u6BD4\u5FEB\u7167 (${chosen.size}/2)`;
    }
    closeComparison.onclick = () => {
      resetComparison();
      compare.focus();
    };
    function rowFor(record) {
      const row = make("article", null, "record-row snapshot-card"), image = make("div", null, "snapshot-thumbnail");
      const method = types[category(record)] || "\u5206\u6790\u5FEB\u7167";
      image.setAttribute("aria-hidden", "true");
      for (const rgb2 of record.colors || []) {
        const swatch = make("span");
        swatch.style.backgroundColor = "rgb(" + rgb2.join(",") + ")";
        image.append(swatch);
      }
      if (!image.childElementCount) image.append(make("strong", method));
      if (record.thumbnail) {
        const img = make("img");
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        image.dataset.loading = "true";
        img.addEventListener("load", () => delete image.dataset.loading, { once: true });
        img.addEventListener("error", () => {
          img.remove();
          delete image.dataset.loading;
        }, { once: true });
        img.src = "/api/analysis/thumbnail/" + encodeURIComponent(record.id);
        image.append(img);
      }
      const info = make("div", null, "record-main"), title = make("strong", record.name || "\u672A\u547D\u540D\u5FEB\u7167");
      info.append(title);
      if (record.valid) {
        const countLabel = record.analysis_type === "photo" ? "\u4E2A\u533A\u57DF" : record.measurement === "qpcr" ? "\u884C\u7ED3\u679C" : "\u6761\u8BFB\u6570";
        info.append(make("small", `${method} \xB7 ${record.roi_count} ${countLabel} \xB7 ${record.simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u6570\u636E"}`));
        if (record.source_name) info.append(make("small", record.source_name));
        if (record.entry_title) {
          const original = make("a", "\u5B9E\u9A8C \xB7 " + record.entry_title, "snapshot-entry-link");
          original.href = "#entry/" + encodeURIComponent(record.entry_id);
          info.append(original);
        }
      } else info.append(make("small", "\u5FEB\u7167\u65E0\u6CD5\u8BFB\u53D6"));
      const created = new Date(record.created_at), time = make("time", timeFormat.format(created) + " \xB7 \u5317\u4EAC\u65F6\u95F4");
      time.dateTime = record.created_at;
      info.append(time);
      row.append(image, info);
      if (!record.valid) return row;
      const actions2 = make("div", null, "snapshot-card-actions"), open = make("button", "\u5728\u7EBF\u67E5\u770B", "button secondary restore-record");
      open.type = "button";
      open.dataset.record = record.id;
      const zip2 = make("a", "\u4E0B\u8F7D ZIP", "button secondary");
      zip2.href = "/api/download/" + encodeURIComponent(record.id);
      zip2.download = "";
      const label = make("label", null, "snapshot-compare-choice"), checkbox = make("input");
      checkbox.type = "checkbox";
      checkbox.dataset.compareRecord = record.id;
      checkbox.setAttribute("aria-label", "\u5BF9\u6BD4 " + title.textContent);
      checkbox.checked = chosen.has(record.id);
      checkbox.disabled = !checkbox.checked && chosen.size === 2;
      checkbox.onchange = () => {
        if (checkbox.checked) chosen.add(record.id);
        else chosen.delete(record.id);
        resetComparison();
        for (const input of list.querySelectorAll("[data-compare-record]")) input.disabled = !input.checked && chosen.size === 2;
      };
      label.append(checkbox, document.createTextNode("\u52A0\u5165\u5BF9\u6BD4"));
      actions2.append(open, zip2, label);
      row.append(actions2);
      return row;
    }
    function render() {
      const query2 = search.value.trim().toLocaleLowerCase();
      const visible = records.filter((record) => (!type.value || category(record) === type.value) && (!query2 || [record.id, record.name, record.entry_title, record.source_name].some((value) => value?.toLocaleLowerCase().includes(query2))));
      status.textContent = visible.length === records.length ? `\u6700\u8FD1 ${records.length} \u4E2A\u5FEB\u7167` : `\u663E\u793A ${visible.length} \u4E2A\uFF0C\u5171 ${records.length} \u4E2A\u5FEB\u7167`;
      const nodes = [];
      let previousDate, group;
      for (const record of visible) {
        const date2 = dateFormat.format(new Date(record.created_at));
        if (date2 !== previousDate) {
          const day = make("h2", date2, "snapshot-day");
          group = make("section", null, "snapshot-day-group");
          group.append(day);
          nodes.push(group);
          previousDate = date2;
        }
        group.append(rowFor(record));
      }
      if (!nodes.length) {
        const empty = make("div", null, "empty-result");
        empty.append(make("p", records.length ? "\u6CA1\u6709\u5339\u914D\u7684\u5FEB\u7167\u3002" : "\u8FD8\u6CA1\u6709\u5FEB\u7167\u3002\u5B8C\u6210\u5206\u6790\u540E\u53EF\u4FDD\u5B58\u5230\u8FD9\u91CC\u3002"));
        if (records.length) {
          const clearFilters = make("button", "\u6E05\u9664\u7B5B\u9009", "button secondary");
          clearFilters.type = "button";
          clearFilters.onclick = () => {
            search.value = "";
            type.value = "";
            render();
            search.focus();
          };
          empty.append(clearFilters);
        }
        nodes.push(empty);
      }
      list.replaceChildren(...nodes);
    }
    search.oninput = render;
    type.onchange = render;
    compare.onclick = async () => {
      if (chosen.size !== 2) return;
      const ticket = ++compareSequence;
      compare.disabled = true;
      comparison.hidden = false;
      compareBody.replaceChildren();
      compareBody.setAttribute("aria-busy", "true");
      compareStatus.textContent = "\u6B63\u5728\u8BFB\u53D6\u4E24\u4EFD\u5FEB\u7167\u7684\u4FDD\u5B58\u503C\u2026";
      compareHeading.focus();
      try {
        const pair = await Promise.all([...chosen].map((id) => request("/api/restore", { id })));
        if (ticket !== compareSequence) return;
        const cards = pair.map((record) => {
          const card = make("section", null, "analysis-snapshot");
          renderSnapshot(card, record);
          return card;
        });
        compareBody.replaceChildren(...cards);
        compareStatus.textContent = "\u6309\u9009\u62E9\u987A\u5E8F\u5E76\u6392\u663E\u793A\u4E24\u4EFD\u539F\u5FEB\u7167\u7684\u4FDD\u5B58\u503C\u3002\u8BF7\u6838\u5BF9\u5404\u81EA\u7684\u5355\u4F4D\u4E0E\u65B9\u6CD5\u3002";
      } catch (error) {
        if (ticket === compareSequence) compareStatus.textContent = error.message;
      } finally {
        if (ticket === compareSequence) {
          compareBody.removeAttribute("aria-busy");
          compare.disabled = false;
        }
      }
    };
    function clear() {
      sequence++;
      records = [];
      chosen.clear();
      resetComparison();
      list.removeAttribute("aria-busy");
      search.value = "";
      type.value = "";
      status.textContent = "";
      list.replaceChildren();
    }
    return {
      clear,
      async open() {
        const ticket = ++sequence;
        search.disabled = type.disabled = compare.disabled = true;
        list.setAttribute("aria-busy", "true");
        status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5206\u6790\u5FEB\u7167\u2026";
        list.replaceChildren(placeholder.content.cloneNode(true));
        try {
          const result = await request("/api/records");
          if (ticket !== sequence || page.hidden) return;
          records = result;
          const available = new Set(records.filter((record) => record.valid).map((record) => record.id));
          for (const id of chosen) if (!available.has(id)) chosen.delete(id);
          resetComparison();
          render();
          revealCards(list, ".snapshot-card");
          search.disabled = type.disabled = false;
          compare.disabled = chosen.size !== 2;
        } catch (error) {
          if (ticket !== sequence || page.hidden) return;
          status.textContent = "";
          list.replaceChildren();
          throw error;
        } finally {
          if (ticket === sequence) list.removeAttribute("aria-busy");
        }
      }
    };
  }

  // web/pages.mjs
  async function confirmWorkspaceAction(page, title, description, invoker) {
    const route = location.hash;
    const wasHidden = page.hidden;
    const confirmed = await window.ColorLensNotebook.confirmAction(title, description, { invoker });
    return Boolean(confirmed && location.hash === route && page.hidden === wasHidden);
  }
  function workspaceAction(page, reportError) {
    const clearError = (form) => form?.querySelector(":scope > .spectral-form-error")?.remove();
    page.addEventListener("reset", (event) => clearError(event.target));
    async function run(operation, focusAfter, form) {
      if (page.inert) return;
      let focus = document.activeElement;
      let notice;
      clearError(form);
      page.inert = true;
      try {
        await operation();
        if (focusAfter) focus = focusAfter;
      } catch (error) {
        reportError(error);
        if (form && !page.hidden && !form.closest("[hidden]")) {
          notice = document.createElement("p");
          notice.className = "spectral-form-error";
          notice.setAttribute("role", "alert");
          notice.tabIndex = -1;
          notice.textContent = error.message;
          form.append(notice);
        }
      } finally {
        page.inert = false;
        if (!page.hidden && document.activeElement === document.body) {
          if (notice) notice.focus();
          else if (focus instanceof HTMLElement && page.contains(focus)) focus.focus({ preventScroll: true });
        }
      }
    }
    run.submit = (event, operation) => {
      event.preventDefault();
      return run(operation, void 0, event.currentTarget);
    };
    return run;
  }
  var listLoads = /* @__PURE__ */ new WeakMap();
  function startListLoad(list) {
    const load = {};
    listLoads.set(list, load);
    list.setAttribute("aria-busy", "true");
    if (!list.childElementCount) {
      list.append(document.getElementById("workspace-loading-rows").content.cloneNode(true));
    }
    return () => {
      if (listLoads.get(list) !== load) return;
      listLoads.delete(list);
      list.removeAttribute("aria-busy");
      list.querySelector(":scope > .workspace-loading-rows")?.remove();
    };
  }
  function mountWorkspacePages() {
    const main = document.querySelector("main");
    function convert(id, title) {
      const original = document.getElementById(id), page = document.createElement("section");
      page.id = id;
      page.className = "workspace-page";
      page.hidden = true;
      page.tabIndex = -1;
      page.append(...original.childNodes);
      original.replaceWith(page);
      main.append(page);
      const heading = page.querySelector(".dialog-header h2"), replacement = document.createElement("h1");
      replacement.id = id + "-heading";
      replacement.textContent = title;
      heading.replaceWith(replacement);
      page.setAttribute("aria-labelledby", replacement.id);
      const back = document.createElement("a");
      back.href = "#notebook";
      back.className = "button secondary";
      back.textContent = "\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C";
      page.querySelector(".close-dialog").replaceWith(back);
      return page;
    }
    convert("records-dialog", "\u5206\u6790\u5FEB\u7167");
    const backup = convert("note-backup-dialog", "\u6570\u636E\u4E0E\u5907\u4EFD");
    const [backupIntro, importExplanation, quotaExplanation] = backup.querySelectorAll(".dialog-description");
    const dataPath = backup.querySelector("label"), actions2 = backup.querySelector(".backup-actions");
    const storage = document.createElement("section");
    storage.className = "backup-panel";
    storage.innerHTML = `
    <h2 tabindex="-1">\u5F53\u524D\u8D26\u53F7\u7528\u91CF</h2>
    <p class="cloud-status" id="storage-status" role="status"></p>
    <div class="cloud-storage-summary">
      <section><h3>\u539F\u59CB\u9644\u4EF6</h3><p id="storage-files-used">\u2014</p><meter id="storage-files-meter" min="0" max="52428800" value="0" aria-label="\u5F53\u524D\u8D26\u53F7\u9644\u4EF6\u7528\u91CF" hidden></meter></section>
      <section><h3>\u6587\u5B57\u4E0E\u5386\u53F2</h3><p id="storage-documents-used">\u2014</p><meter id="storage-documents-meter" min="0" max="10485760" value="0" aria-label="\u5F53\u524D\u8D26\u53F7\u6587\u5B57\u4E0E\u5386\u53F2\u7528\u91CF" hidden></meter></section>
    </div>
    <button type="button" class="button secondary" id="storage-retry" hidden data-optic="sync">\u91CD\u65B0\u8BFB\u53D6\u7528\u91CF</button>`;
    dataPath.before(storage);
    storage.append(dataPath, quotaExplanation);
    const storageStatus = storage.querySelector("#storage-status");
    const storageRetry = storage.querySelector("#storage-retry");
    const usage = storage.querySelector(".cloud-storage-summary");
    const pathInput = dataPath.querySelector("input");
    const usageRows = [
      { key: "file_bytes", text: storage.querySelector("#storage-files-used"), meter: storage.querySelector("#storage-files-meter") },
      { key: "doc_bytes", text: storage.querySelector("#storage-documents-used"), meter: storage.querySelector("#storage-documents-meter") }
    ];
    let storageRequest = 0;
    async function loadStorage() {
      const ticket = ++storageRequest;
      usage.setAttribute("aria-busy", "true");
      storageStatus.textContent = "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u8D26\u53F7\u7528\u91CF\u2026";
      storageRetry.setAttribute("aria-disabled", "true");
      dataPath.hidden = true;
      for (const { text: text2, meter } of usageRows) {
        text2.textContent = "\u2014";
        meter.hidden = true;
      }
      try {
        await window.ColorLensCloud.ready;
        const info = await request("/api/notebook/info");
        if (ticket !== storageRequest) return;
        for (const { key: key2, text: text2, meter } of usageRows) {
          text2.textContent = `\u5DF2\u7528 ${(info[key2] / 1048576).toFixed(2)} / ${meter.max / 1048576} MB`;
          meter.value = Math.min(info[key2], meter.max);
          meter.hidden = false;
        }
        pathInput.value = info.data_directory;
        dataPath.hidden = false;
        storageStatus.textContent = storageRetry.hidden ? "" : "\u5DF2\u66F4\u65B0\u5F53\u524D\u8D26\u53F7\u7528\u91CF\u3002";
        if (document.activeElement === storageRetry) storage.querySelector("h2").focus({ preventScroll: true });
        storageRetry.hidden = true;
      } catch (error) {
        if (ticket !== storageRequest) return;
        for (const { text: text2 } of usageRows) text2.textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6";
        storageStatus.textContent = "\u8BFB\u53D6\u7528\u91CF\u5931\u8D25\u3002" + error.message;
        storageRetry.hidden = false;
      } finally {
        if (ticket === storageRequest) {
          usage.removeAttribute("aria-busy");
          storageRetry.removeAttribute("aria-disabled");
        }
      }
    }
    storageRetry.onclick = () => {
      if (!usage.hasAttribute("aria-busy")) void loadStorage();
    };
    const zip2 = document.createElement("section");
    zip2.className = "backup-panel";
    zip2.innerHTML = "<h2>\u4E2A\u4EBA\u5B9E\u9A8C\u5907\u4EFD ZIP</h2>";
    actions2.before(zip2);
    zip2.append(backupIntro, actions2, importExplanation, backup.querySelector("#note-backup-status"));
    const guide = convert("notebook-guide-dialog", "\u4F7F\u7528\u6307\u5357"), analysis = document.getElementById("guide-dialog"), chapter = document.createElement("section");
    chapter.id = "guide-dialog";
    chapter.className = "guide-chapter";
    chapter.append(...analysis.childNodes);
    analysis.replaceWith(chapter);
    chapter.querySelector(".close-dialog").remove();
    guide.append(chapter);
    const step = chapter.querySelector(".guide-steps li:last-child p");
    step.textContent = "\u4FDD\u5B58\u81F3\u81EA\u5DF1\u7684\u4E91\u7AEF\u5B9E\u9A8C\u8BB0\u5F55\u3002\u5206\u6790\u5FEB\u7167\u53EF\u4EE5\u76F4\u63A5\u5728\u7EBF\u67E5\u770B\uFF1B\u9700\u8981\u79BB\u7EBF\u5907\u4EFD\u65F6\u518D\u4E3B\u52A8\u4E0B\u8F7D ZIP\uFF0C\u65E5\u5E38\u9605\u8BFB\u4E0D\u9700\u8981\u5148\u4E0B\u8F7D\u6587\u4EF6\u3002";
    const samples = document.createElement("section");
    samples.className = "guide-chapter";
    samples.innerHTML = "<h2>\u6837\u672C\u53F0\u8D26\u3001\u5206\u88C5\u4E0E\u51BB\u5B58\u4F4D\u7F6E</h2><p>\u201C\u6837\u672C\u4E0E\u51BB\u5B58\u201D\u9ED8\u8BA4\u6253\u5F00\u81EA\u5DF1\u7684\u79C1\u6709\u7A7A\u95F4\u3002\u4E5F\u53EF\u5728\u5DF2\u7ECF\u52A0\u5165\u7684\u56E2\u961F\u767B\u8BB0\u6837\u672C\uFF0C\u9700\u660E\u786E\u786E\u8BA4\uFF1B\u8D1F\u8D23\u4EBA/\u7F16\u8F91\u8005\u53EF\u4FEE\u6539\uFF0C\u8BC4\u9605\u8005/\u53EA\u8BFB\u6210\u5458\u4EC5\u67E5\u770B\u3002\u56E2\u961F\u6837\u672C\u4E0D\u516C\u5F00\u4F60\u7684\u79C1\u4EBA\u5B9E\u9A8C\u6216\u5176\u4ED6\u7A7A\u95F4\u6837\u672C\u3002</p><p>\u5148\u767B\u8BB0\u51B0\u7BB1/\u5E93\u4F4D\u3001\u67B6/\u5C42\u548C\u56FA\u5B9A\u5C3A\u5BF8\u51BB\u5B58\u76D2\uFF0C\u518D\u7528 A1 \u7B49\u5750\u6807\u767B\u8BB0\u6837\u672C\uFF0C\u5B54\u4F4D\u4E0D\u80FD\u8986\u76D6\u3002\u4FDD\u5B58\u6761\u4EF6\u662F\u4EBA\u5DE5\u58F0\u660E\uFF0C\u4E0D\u662F\u5B9E\u65F6\u6E29\u5EA6\u3002\u552F\u4E00\u7F16\u53F7\u548C\u5355\u4F4D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF0C\u652F/\u4EFD\u53EA\u80FD\u586B\u6574\u6570\uFF0C\u5176\u4ED6\u5355\u4F4D\u6700\u591A\u516D\u4F4D\u5C0F\u6570\uFF0C\u4E0D\u81EA\u52A8\u6362\u7B97\u5355\u4F4D\u6216\u76F8\u52A0\u4E0D\u540C\u5355\u4F4D\u3002</p><p>\u9886\u7528\u3001\u8865\u5165\u3001\u76D8\u70B9\u6821\u6B63\u3001\u8D44\u6599\u4FEE\u8BA2\u548C\u79FB\u5E93\u5747\u9700\u539F\u56E0\u5E76\u8FFD\u52A0\u6D41\u6C34\u3002\u5206\u88C5\u4F1A\u539F\u5B50\u6263\u9664\u6BCD\u6837\u672C\u6570\u91CF\u3001\u521B\u5EFA\u540C\u5355\u4F4D\u5B50\u6837\u672C\u5E76\u4FDD\u7559\u8C31\u7CFB\uFF1B\u4F59\u91CF\u4E3A\u96F6\u4E0D\u81EA\u52A8\u91CA\u653E\u6BCD\u7BA1\u5B54\u4F4D\u3002\u4EC5\u96F6\u4F59\u91CF\u53EF\u5F52\u6863\u5E76\u91CA\u653E\u4F4D\u7F6E\uFF0C\u5386\u53F2\u4E0D\u4F1A\u5220\u9664\u3002\u5E76\u53D1\u4FEE\u8BA2\u3001\u5360\u4F4D\u6216\u914D\u989D\u5931\u8D25\u4E0D\u90E8\u5206\u6263\u5E93\u5B58\u3002</p><p>\u5B9E\u9A8C\u7F16\u8F91\u5668\u7684\u201C\u5173\u8054\u6837\u672C\u201D\u5EFA\u7ACB\u53EA\u5C5E\u4E8E\u4F60\u7684\u53CC\u5411\u5173\u8054\uFF0C\u4E0D\u6539\u53D8\u5B9E\u9A8C\u539F\u6587/\u5B8C\u6210\u9501\u5B9A\uFF0C\u4E5F\u4E0D\u8BA9\u5176\u4ED6\u56E2\u961F\u6210\u5458\u770B\u5230\u4F60\u7684\u5B9E\u9A8C\u6807\u9898\u6216\u9644\u4EF6\u3002\u9700\u8981\u5907\u4EFD\u65F6\u4E3B\u52A8\u5BFC\u51FA\u5355\u6837\u672C JSON\uFF1B\u4E2A\u4EBA\u5B9E\u9A8C ZIP \u4E0D\u5305\u542B\u6837\u672C\u7A7A\u95F4\u6216\u6D41\u6C34\u3002\u8BD5\u5242\u6279\u6B21\u548C\u91C7\u8D2D\u5BA1\u6279\u5728\u72EC\u7ACB\u7684\u201C\u5E93\u5B58\u4E0E\u91C7\u8D2D\u201D\u9875\u9762\uFF1B\u5F53\u524D\u65E0\u5168\u7A7A\u95F4\u5BFC\u5165\u6062\u590D\u3001\u6761\u7801\u786C\u4EF6\u3001\u79BB\u7EBF\u6216\u5408\u89C4\u8BA4\u8BC1\u3002</p>";
    guide.append(samples);
    const inventory = document.createElement("section");
    inventory.className = "guide-chapter";
    inventory.innerHTML = "<h2>\u5E93\u5B58\u6279\u6B21\u4E0E\u56E2\u961F\u91C7\u8D2D</h2><p>\u201C\u5E93\u5B58\u4E0E\u91C7\u8D2D\u201D\u9ED8\u8BA4\u663E\u793A\u81EA\u5DF1\u7684\u6279\u6B21\u3002\u56E2\u961F\u7A7A\u95F4\u5185\u8D1F\u8D23\u4EBA/\u7F16\u8F91\u8005\u53EF\u767B\u8BB0\u6279\u6B21\u3001\u64CD\u4F5C\u4F59\u91CF\uFF1B\u8BC4\u9605\u8005/\u53EA\u8BFB\u6210\u5458\u4EC5\u67E5\u770B\u3002\u767B\u8BB0\u56E2\u961F\u6279\u6B21\u6216\u63D0\u4EA4\u91C7\u8D2D\u7533\u8BF7\u524D\u987B\u660E\u786E\u6388\u6743\uFF0C\u5168\u56E2\u961F\u6210\u5458\u53EF\u89C1\u8BE5\u7A7A\u95F4\u7684\u6279\u6B21\u3001\u7533\u8BF7\u3001\u91D1\u989D\u4E0E\u6D41\u6C34\u3002</p><p>\u7F16\u53F7\u3001\u5382\u5BB6\u3001\u8D27\u53F7\u3001\u6279\u53F7\u548C\u5355\u4F4D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF1B\u4E0D\u540C\u5355\u4F4D\u4E0D\u81EA\u52A8\u6362\u7B97\u3002\u9886\u7528\u3001\u8865\u5165\u3001\u76D8\u70B9\u6821\u6B63\u3001\u8D44\u6599\u4FEE\u8BA2\u3001\u5904\u7F6E\u5747\u9700\u539F\u56E0\u5E76\u8FFD\u52A0\u6D41\u6C34\u3002\u5230\u671F\u65E5\u6309\u5317\u4EAC\u65F6\u95F4\u5224\u65AD\uFF1B\u5DF2\u8FC7\u671F\u6279\u6B21\u4E0D\u80FD\u666E\u901A\u9886\u7528\uFF0C\u53EF\u4EE5\u767B\u8BB0\u5904\u7F6E\u3002\u4F4E\u5E93\u5B58\u4E0E\u5230\u671F\u63D0\u9192\u53EA\u5728\u9875\u9762\u663E\u793A\uFF0C\u4E0D\u53D1\u9001\u901A\u77E5\u3002\u4EC5\u96F6\u4F59\u91CF\u53EF\u5F52\u6863\uFF0C\u5386\u53F2\u4FDD\u7559\u3002</p><p>\u56E2\u961F\u7F16\u8F91\u8005\u63D0\u4EA4\u5355\u54C1\u91C7\u8D2D\u7533\u8BF7\uFF0C\u8D1F\u8D23\u4EBA\u4E0D\u80FD\u5BA1\u6279\u81EA\u5DF1\u7684\u7533\u8BF7\u3002\u6279\u51C6\u540E\u53EF\u5206\u6B21\u6536\u8D27\u5230\u540C\u7A7A\u95F4\u3001\u540C\u5355\u4F4D\u4E14\u8EAB\u4EFD\u5339\u914D\u7684\u6279\u6B21\uFF1B\u586B\u5199\u6536\u8D27\u5355\u53F7\uFF0C\u540C\u4E00\u7533\u8BF7\u7684\u540C\u4E00\u5355\u53F7\u548C\u5185\u5BB9\u91CD\u590D\u63D0\u4EA4\u4E0D\u4F1A\u91CD\u590D\u5165\u5E93\u3002\u5E76\u53D1\u3001\u914D\u989D\u6216\u6743\u9650\u5931\u8D25\u6574\u7B14\u56DE\u6EDA\u3002\u8D1F\u8D23\u4EBA\u53EF\u5173\u95ED\u90E8\u5206\u6536\u8D27\u7533\u8BF7\uFF0C\u4E0D\u64A4\u9500\u5DF2\u5165\u5E93\u4F59\u91CF\u3002\u5F53\u524D\u91D1\u989D\u4E3A\u4EBA\u6C11\u5E01\u9884\u4F30\u603B\u989D\uFF0C\u4E0D\u662F\u4ED8\u6B3E\u3001\u8D22\u52A1\u51ED\u8BC1\u6216\u5411\u4F9B\u5E94\u5546\u4E0B\u5355\u3002</p><p>\u4EC5\u4E3B\u52A8\u70B9\u51FB\u5355\u6279\u6B21/\u5355\u7533\u8BF7 JSON \u5BFC\u51FA\u65F6\u4E0B\u8F7D\uFF1B\u4E2A\u4EBA\u5B9E\u9A8C ZIP \u4E0D\u5305\u542B\u5E93\u5B58\u91C7\u8D2D\u3002\u5C1A\u65E0\u5168\u7A7A\u95F4\u6062\u590D\u3001\u591A\u7EA7\u5BA1\u6279\u3001\u4F9B\u5E94\u5546\u652F\u4ED8\u6216\u81EA\u52A8\u8D22\u52A1\u5BF9\u8D26\u3002</p>";
    guide.append(inventory);
    const equipment = document.createElement("section");
    equipment.className = "guide-chapter";
    equipment.innerHTML = "<h2>\u8BBE\u5907\u9884\u7EA6\u4E0E\u4EBA\u5DE5\u4F7F\u7528\u8BB0\u5F55</h2><p>\u201C\u8BBE\u5907\u4E0E\u9884\u7EA6\u201D\u9ED8\u8BA4\u6253\u5F00\u79C1\u4EBA\u7A7A\u95F4\u3002\u81EA\u5DF1\u7684\u8BBE\u5907\u6216\u56E2\u961F\u8D1F\u8D23\u4EBA\u624D\u53EF\u767B\u8BB0\u8BBE\u5907\u3001\u4FEE\u6539\u8D44\u6599\u3001\u5207\u6362\u7EF4\u62A4/\u53EF\u7528\u72B6\u6001\u6216\u505C\u7528\uFF1B\u56E2\u961F\u7F16\u8F91\u8005\u53EF\u9884\u7EA6\uFF0C\u8BC4\u9605\u8005/\u53EA\u8BFB\u6210\u5458\u4EC5\u67E5\u770B\u3002\u56E2\u961F\u8BBE\u5907\u3001\u9884\u7EA6\u7528\u9014\u4E0E\u4F7F\u7528\u8BB0\u5F55\u5BF9\u5168\u56E2\u961F\u53EF\u89C1\u3002</p><p>\u9884\u7EA6\u4F7F\u7528\u672C\u673A\u65F6\u533A\u8F93\u5165\uFF0C\u63D0\u4EA4\u540E\u6309\u5E26\u65F6\u533A\u7684\u65F6\u95F4\u4FDD\u5B58\uFF1B\u5355\u6B21 1 \u5206\u949F\u81F3 7 \u5929\u3002\u670D\u52A1\u5668\u62D2\u7EDD\u540C\u4E00\u8BBE\u5907\u7684\u91CD\u53E0\u6709\u6548\u9884\u7EA6\uFF0C\u76F8\u90BB\u65F6\u6BB5\u53EF\u4EE5\u9884\u7EA6\uFF1B\u7EF4\u62A4\u6216\u505C\u7528\u8BBE\u5907\u4E0D\u80FD\u65B0\u589E\u9884\u7EA6\u3002\u5B58\u5728\u5C1A\u672A\u7ED3\u675F\u7684\u6709\u6548\u9884\u7EA6\u65F6\uFF0C\u5FC5\u987B\u5148\u660E\u786E\u53D6\u6D88\uFF0C\u4E0D\u80FD\u9759\u9ED8\u5207\u6362\u7EF4\u62A4\u6216\u505C\u7528\u3002</p><p>\u672C\u4EBA\u6216\u8D1F\u8D23\u4EBA\u53EF\u586B\u5199\u539F\u56E0\u53D6\u6D88\u9884\u7EA6\uFF1B\u5230\u9884\u7EA6\u5F00\u59CB\u540E\uFF0C\u4E5F\u53EF\u586B\u5199\u5B9E\u9645\u5F00\u59CB/\u7ED3\u675F\u65F6\u95F4\u4E0E\u4F7F\u7528\u8BF4\u660E\uFF0C\u8FFD\u52A0\u4EBA\u5DE5\u4F7F\u7528\u8BB0\u5F55\u3002\u4FEE\u6539\u9700\u901A\u8FC7\u5F53\u524D\u6743\u9650\u4E0E\u7248\u672C\u68C0\u67E5\uFF0C\u4E0D\u8986\u76D6\u65E2\u6709\u5386\u53F2\u3002\u4EBA\u5DE5\u767B\u8BB0\u4E0D\u4EE3\u8868\u8BBE\u5907\u9065\u6D4B\u3001\u4EEA\u5668\u539F\u59CB\u6D4B\u91CF\u3001\u771F\u5B9E\u8BA1\u8D39\u6216\u53EF\u9760\u51FA\u52E4\u8BC1\u660E\u3002</p><p>\u9875\u9762\u663E\u793A\u8FD1\u671F\u52A8\u6001\uFF1B\u53EA\u6709\u4E3B\u52A8\u5BFC\u51FA\u8BBE\u5907 JSON \u624D\u4E0B\u8F7D\u5B8C\u6574\u8BB0\u5F55\u3002\u4E2A\u4EBA\u5B9E\u9A8C ZIP \u4E0D\u5305\u542B\u8BBE\u5907\u9884\u7EA6\uFF0C\u5C1A\u65E0\u786C\u4EF6\u8FDE\u63A5\u3001\u81EA\u52A8\u8BA1\u8D39\u3001\u63D0\u9192\u90AE\u4EF6\u6216\u5168\u7A7A\u95F4\u6062\u590D\u3002</p>";
    guide.append(equipment);
    const teams = document.createElement("section");
    teams.className = "guide-chapter";
    teams.innerHTML = "<h2>\u56E2\u961F\u9879\u76EE\u4E0E\u9010\u7248\u8BC4\u9605</h2><p>\u5728\u201C\u56E2\u961F\u4E0E\u8BC4\u9605\u201D\u521B\u5EFA\u56E2\u961F\u548C\u9879\u76EE\uFF0C\u6309\u5DF2\u9A8C\u8BC1\u90AE\u7BB1\u9080\u8BF7\u7F16\u8F91\u8005\u3001\u8BC4\u9605\u8005\u6216\u53EA\u8BFB\u6210\u5458\u3002\u9080\u8BF7\u5728\u5BF9\u65B9\u767B\u5F55\u540E\u7684\u56E2\u961F\u9875\u9762\u51FA\u73B0\uFF0C7 \u5929\u6709\u6548\uFF0C\u672C\u9636\u6BB5\u4E0D\u53D1\u9001\u9080\u8BF7\u90AE\u4EF6\uFF1B\u65B0\u7528\u6237\u4ECD\u9700\u5B8C\u6210\u5B9E\u9A8C\u5BA4\u9080\u8BF7\u7801\u6CE8\u518C\u3002</p><p>\u79C1\u4EBA\u5B9E\u9A8C\u4E0D\u4F1A\u81EA\u52A8\u516C\u5F00\u3002\u7F16\u8F91\u8005\u9009\u62E9\u81EA\u5DF1\u7684\u5DF2\u4FDD\u5B58\u7B14\u8BB0\uFF0C\u9884\u89C8\u5B8C\u6574\u6587\u5B57\u3001\u52FE\u9009\u6388\u6743\u540E\u624D\u63D0\u4EA4\u7ED9\u6574\u4E2A\u56E2\u961F\u3002\u4E0D\u5305\u542B\u539F\u9644\u4EF6\u3001\u6B63\u6587\u56FE\u7247\u3001\u79C1\u4EBA\u4FEE\u6539\u5386\u53F2\u3001\u539F\u751F\u5206\u6790\u5FEB\u7167\u548C AI \u8349\u7A3F\uFF1B\u4E3B\u52A8\u7C98\u8D34\u5728\u6B63\u6587\u6216\u7ED3\u679C\u4E2D\u7684\u6458\u8981\u6587\u5B57\u4ECD\u4F1A\u5305\u542B\u3002</p><p>\u8BC4\u8BBA\u4E0E\u8BC4\u9605\u6309\u63D0\u4EA4\u7248\u672C\u4FDD\u7559\uFF0C\u4E0D\u80FD\u8BC4\u9605\u81EA\u5DF1\u7684\u7A3F\u4EF6\u3002\u4FEE\u6539\u79C1\u4EBA\u539F\u4EF6\u4E0D\u66F4\u65B0\u56E2\u961F\u7A3F\uFF0C\u53EA\u6709\u4E3B\u52A8\u53D1\u5E03\u65B0\u7248\u624D\u66F4\u65B0\uFF0C\u5E76\u91CD\u65B0\u53D8\u4E3A\u5F85\u8BC4\u9605\u3002\u539F\u63D0\u4EA4\u8005\u6216\u8D1F\u8D23\u4EBA\u53EF\u586B\u8BF4\u660E\u64A4\u56DE\uFF1B\u56E2\u961F\u4E0D\u518D\u663E\u793A\u6B63\u6587\u7248\u672C\uFF0C\u4F46\u5DF2\u590D\u5236\u5185\u5BB9\u4E0D\u80FD\u6536\u56DE\u3002\u89D2\u8272\u548C\u79FB\u9664\u64CD\u4F5C\u7531\u670D\u52A1\u7AEF\u9010\u6B21\u6821\u9A8C\uFF0C\u5E73\u53F0\u7BA1\u7406\u5458\u4E0D\u81EA\u52A8\u83B7\u5F97\u79C1\u4EBA\u56E2\u961F\u8BBF\u95EE\u6743\u3002</p><p>\u53EA\u6709\u4E3B\u52A8\u70B9\u51FB\u201C\u5BFC\u51FA\u6B64\u63D0\u4EA4 JSON\u201D\u624D\u4E0B\u8F7D\uFF0C\u5305\u542B\u8FD9\u4EFD\u63D0\u4EA4\u7684\u6587\u5B57\u7248\u672C\u548C\u52A8\u6001\uFF1B\u4E0D\u662F\u5168\u56E2\u961F\u5907\u4EFD\uFF0C\u73B0\u6709\u4E2A\u4EBA\u5B9E\u9A8C ZIP \u4E5F\u4E0D\u5305\u542B\u56E2\u961F\u5173\u7CFB\u3002\u672C\u9636\u6BB5\u6309\u7EA6\u5B9A\u4EC5\u63D0\u4F9B\u5185\u90E8\u5BA1\u6838\u7559\u75D5\uFF0C\u8BB0\u5F55\u8D26\u53F7\u3001\u65F6\u95F4\u3001\u7248\u672C\u53CA\u610F\u89C1\uFF1B\u4E0D\u662F\u771F\u5B9E\u7535\u5B50\u7B7E\u7F72\u3001\u7B2C\u4E09\u65B9\u5B9E\u540D\u8BA4\u8BC1\u6216\u5408\u89C4\u8BA4\u8BC1\u3002\u5F53\u524D\u4E5F\u4E0D\u662F\u5B9E\u65F6\u5171\u540C\u7F16\u8F91\u6216\u5171\u4EAB\u9644\u4EF6\u3002</p>";
    guide.append(teams);
    const templates = document.createElement("section");
    templates.className = "guide-chapter";
    templates.innerHTML = "<h2>\u5B9E\u9A8C\u6A21\u677F\u4E0E\u7248\u672C\u6765\u6E90</h2><p>\u5728\u201C\u5B9E\u9A8C\u6A21\u677F\u201D\u67E5\u770B\u539F\u521B qPCR\u3001ELISA\u3001BCA \u8BB0\u5F55\u6846\u67B6\uFF0C\u6216\u65B0\u5EFA\u81EA\u5DF1\u7684\u6A21\u677F\u3002\u53EF\u7F16\u8F91\u4E94\u4E2A\u8BB0\u5F55\u680F\u76EE\u3001\u6587\u672C/\u6570\u503C/\u65E5\u671F/\u4E0B\u62C9/\u52FE\u9009\u5B57\u6BB5\u4E0E\u68C0\u67E5\u5355\u3002\u5185\u7F6E\u6A21\u677F\u53EA\u80FD\u53E6\u5B58\u4E2A\u4EBA\u526F\u672C\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u8BD5\u5242\u76D2\u8BF4\u660E\u4E66\u3002</p><p>\u70B9\u51FB\u201C\u4F7F\u7528\u6A21\u677F\u65B0\u5EFA\u201D\u540E\uFF0C\u8BB0\u5F55\u4FDD\u5B58\u5F53\u65F6\u7684\u6A21\u677F\u7248\u672C\uFF1B\u4EE5\u540E\u4FEE\u6539\u6A21\u677F\u4E0D\u4F1A\u66F4\u6539\u65E7\u5B9E\u9A8C\u3002\u8349\u7A3F\u5141\u8BB8\u5FC5\u586B\u9879\u7559\u7A7A\uFF0C\u5B8C\u6210\u8BB0\u5F55\u524D\u5FC5\u987B\u8865\u9F50\uFF1B\u518D\u6B21\u5B9E\u9A8C\u4FDD\u7559\u6A21\u677F\u7248\u672C\uFF0C\u4F46\u6E05\u7A7A\u539F\u5B57\u6BB5\u503C\u4E0E\u52FE\u9009\u3002\u4E2A\u4EBA\u6A21\u677F\u4EC5\u81EA\u5DF1\u53EF\u89C1\uFF0C\u6A21\u677F\u7F16\u8F91\u9700\u4E3B\u52A8\u4FDD\u5B58\u3002</p><p>\u5355\u4E2A\u6A21\u677F\u53EF\u4E3B\u52A8\u5BFC\u51FA/\u5BFC\u5165 JSON\u3002\u5DF2\u4F7F\u7528\u7684\u6A21\u677F\u5B9A\u4E49\u3001\u5B57\u6BB5\u548C\u68C0\u67E5\u72B6\u6001\u968F\u5B9E\u9A8C ZIP \u4FDD\u5B58\uFF0C\u5BFC\u5165\u5EFA\u7ACB\u6807\u8BB0\u6765\u6E90\u7684\u65B0\u526F\u672C\uFF0C\u4E0D\u8986\u76D6\u539F\u8BB0\u5F55\u3002\u5B9E\u9A8C ZIP \u4E0D\u5305\u542B\u672A\u4F7F\u7528\u7684\u6A21\u677F\u5E93\u53CA\u5176\u5168\u90E8\u5386\u53F2\u3002\u68C0\u67E5\u5355\u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u6216\u5916\u90E8\u8BA4\u8BC1\u3002</p>";
    guide.append(templates);
    const qpcr = document.createElement("section");
    qpcr.className = "guide-chapter";
    qpcr.innerHTML = '<h2>qPCR / RT-qPCR \u8868\u8FBE\u91CF\u5206\u6790</h2><ol class="guide-steps"><li><h3>\u9009\u62E9\u8F93\u5165\u7248\u672C\u4E0E\u65B9\u6CD5</h3><p>\u5728\u201C\u5206\u6790\u5DE5\u5177\u201D\u7684\u65B9\u6CD5\u9009\u62E9\u4E2D\u9009 qPCR\u3002\u5FEB\u6377\u7248\u9002\u5408\u5C11\u91CF\u6837\u672C\uFF1B\u6279\u91CF\u7248\u53EF\u5BFC\u5165 CSV / TSV \u6216\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u8868\u683C\u3002\u9009\u62E9\u5DF2\u6709 \u0394Ct \u6216\u539F\u59CB Ct\uFF0C\u0394Ct \u5B9A\u4E49\u4E3A\u76EE\u6807 Ct\u2212\u5185\u53C2 Ct\u3002\u5207\u6362\u6570\u503C\u7C7B\u578B\u4F1A\u6E05\u7A7A\u65E7\u6570\u503C\uFF0C\u907F\u514D\u8BEF\u7B97\u3002</p></li><li><h3>\u6839\u636E\u5B9E\u9A8C\u524D\u63D0\u9009\u62E9\u516C\u5F0F</h3><p>\u65E0\u5BF9\u7167\u65F6\u7528 2^(-\u0394Ct)\uFF0C\u4EC5\u4E3A\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF\uFF1B\u6709\u5BF9\u7167\u65F6\u7528 2^(-\u0394\u0394Ct)\u3002\u7B49\u6548\u7387\u6821\u6B63\u9700\u8981\u76EE\u6807\u4E0E\u5185\u53C2\u5177\u6709\u76F8\u540C\u3001\u5DF2\u9A8C\u8BC1\u7684\u6548\u7387\uFF1B\u4E0D\u540C\u6548\u7387\u7528 Pfaffl\uFF0C\u5FC5\u987B\u63D0\u4F9B\u4E24\u79CD\u539F\u59CB Ct \u548C\u5404\u81EA\u6548\u7387\u3002\u6807\u51C6\u66F2\u7EBF\u6CD5\u9700\u8981\u81F3\u5C11\u4E09\u4E2A\u4E0D\u540C\u7684\u5DF2\u77E5\u6B63\u6570\u91CF\u6807\u51C6\u54C1\u53CA Ct\uFF0C\u8F93\u51FA\u4E0E\u6807\u51C6\u54C1\u540C\u5355\u4F4D\u7684\u6A21\u677F\u91CF\uFF0C\u4E0D\u80FD\u53EA\u9760 \u0394Ct \u63A8\u7B97\u7EDD\u5BF9\u62F7\u8D1D\u6570\u3002</p></li><li><h3>\u6B63\u786E\u533A\u5206\u6837\u672C\u4E0E\u6280\u672F\u5B54</h3><p>\u6279\u91CF \u0394Ct \u5FC5\u9700\u8868\u5934\u4E3A sample_id,group,delta_ct\uFF1B\u539F\u59CB Ct \u4E3A sample_id,group,ct_target,ct_reference\uFF0C\u6807\u51C6\u66F2\u7EBF\u672A\u77E5\u6837\u672C\u4E0D\u9700 ct_reference\u3002\u53EF\u52A0 target \u5217\uFF1B\u914D\u5BF9\u5206\u6790\u52A0 pair_id\u3002\u76F8\u540C target + sample_id \u5148\u5E73\u5747\u6280\u672F\u884C\uFF0C\u518D\u6309\u6837\u672C ID \u7B49\u6743\u7EDF\u8BA1\u3002\u72EC\u7ACB\u6837\u672C\u4F7F\u7528\u4E0D\u540C ID\uFF1B\u4EC5\u6280\u672F\u91CD\u590D\u4E0D\u8981\u58F0\u660E\u4E3A\u751F\u7269\u91CD\u590D\u3002\u6548\u7387\u6821\u6B63 / Pfaffl \u672C\u7248\u8BF7\u9010\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u6790\u3002</p></li><li><h3>\u8BA1\u7B97\u3001\u4FDD\u5B58\u4E0E\u590D\u6838</h3><p>\u586B\u5199\u5185\u53C2\u3001\u5BF9\u7167\u6216\u6807\u51C6\u54C1\uFF0C\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002\u7ED3\u679C\u5305\u62EC \u0394Ct\u3001\u9002\u7528\u65F6\u7684 \u0394\u0394Ct\u3001\u8868\u8FBE\u500D\u6570\u3001log\u2082FC \u548C\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1\uFF1B\u4E0D\u4EA7\u751F p \u503C\u6216\u663E\u8457\u6027\u3002\u6807\u51C6\u66F2\u7EBF\u663E\u793A\u62DF\u5408\u53C2\u6570\u3001\u6548\u7387\u4E0E\u5916\u63A8\u63D0\u793A\u3002\u4FDD\u5B58\u540E\u5728\u201C\u5206\u6790\u5FEB\u7167\u201D\u5728\u7EBF\u67E5\u770B\uFF0C\u53EA\u6709\u4E3B\u52A8\u5BFC\u51FA\u624D\u4E0B\u8F7D ZIP\u3002\u9700\u8981 DeepSeek \u89E3\u8BFB\u65F6\uFF0C\u5148\u5728\u5B9E\u9A8C\u8BB0\u5F55\u4E2D\u9009\u62E9\u5FEB\u7167\u3001\u9884\u89C8\u53D1\u9001\u5185\u5BB9\u5E76\u6388\u6743\u3002</p></li></ol><p class="cloud-warning">\u57FA\u6570 2 \u9700\u8981\u76EE\u6807\u548C\u5185\u53C2\u6269\u589E\u6548\u7387\u63A5\u8FD1 100% \u4E14\u76F8\u8FD1\u3002\u672A\u6269\u589E\u3001Undetermined\u3001\u7A7A\u767D\u6216 Ct=0 \u4E0D\u80FD\u586B\u4F5C\u6709\u6548 Ct\u3002\u8F6F\u4EF6\u4E0D\u68C0\u67E5\u539F\u59CB\u6269\u589E / \u7194\u89E3\u66F2\u7EBF\u3001NTC\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u53CA\u68C0\u51FA\u9650\uFF1B\u8F93\u51FA\u4E0D\u662F\u4E34\u5E8A\u7ED3\u8BBA\u3002</p>';
    guide.append(qpcr);
    const chart2 = document.createElement("p");
    chart2.textContent = "\u7ED3\u679C\u56FE\u6309\u76EE\u6807\u57FA\u56E0\u5207\u6362\uFF0C\u6BCF\u70B9\u4E3A\u5408\u5E76\u6280\u672F\u884C\u540E\u7684\u4E00\u4E2A\u6837\u672C ID\uFF0C\u6A2A\u7EBF\u4E3A\u7B97\u672F\u5747\u503C\uFF0C\u8BEF\u5DEE\u7EBF\u4E3A\u6837\u672C SD\uFF1Bn<2 \u4E0D\u663E\u793A SD\u3002\u4E0D\u662F SEM\u3001\u7F6E\u4FE1\u533A\u95F4\u6216\u663E\u8457\u6027\u68C0\u9A8C\u3002SVG / PNG \u4EC5\u5728\u4E3B\u52A8\u70B9\u51FB\u56FE\u5F62\u5BFC\u51FA\u65F6\u4E0B\u8F7D\uFF0C\u67E5\u770B\u8BB0\u5F55\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\u3002";
    qpcr.append(chart2);
    const elisa = document.createElement("section");
    elisa.className = "guide-chapter";
    elisa.innerHTML = '<h2>ELISA \u6807\u51C6\u66F2\u7EBF\u4E0E\u6D53\u5EA6</h2><p>\u5728\u201C\u5206\u6790\u5DE5\u5177\u201D\u9009\u62E9 IL-6\u3001IL-10\u3001TNF-\u03B1\u3001IL-1\u03B2 \u6216 IFN-\u03B3\uFF0C\u518D\u628A\u201CELISA \u5206\u6790\u65B9\u5F0F\u201D\u5207\u6362\u4E3A\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u5B9A\u91CF\u3002\u539F\u6709\u201C\u4EC5\u6574\u7406 OD\u201D\u4ECD\u4FDD\u7559\u3002\u8F93\u5165\u5B9E\u9645\u6807\u51C6\u54C1\u3001\u6837\u672C\u8BFB\u6570\u3001\u6D53\u5EA6\u5355\u4F4D\u53CA\u7A00\u91CA\u500D\u6570\uFF1B\u672A\u7A00\u91CA\u586B 1\u3002</p><p>4PL \u81F3\u5C11 6 \u4E2A\u4E0D\u540C\u6D53\u5EA6\u30015PL \u81F3\u5C11 8 \u4E2A\uFF0C\u5176\u4E2D\u81F3\u591A\u4E00\u4E2A\u4E3A\u96F6\u6807\u51C6\uFF1Bblank \u4E0D\u81EA\u52A8\u7B97\u96F6\u6807\u51C6\u3002\u53C2\u8003 OD \u987B\u5168\u586B\u6216\u5168\u7559\u7A7A\uFF1B\u53EA\u6709\u672A\u5728\u4EEA\u5668\u7AEF\u6263\u8FC7\u7A7A\u767D\u65F6\u624D\u52FE\u9009\u8F6F\u4EF6\u6263\u9664\uFF0C\u9632\u6B62\u91CD\u590D\u6821\u6B63\u3002\u5404\u6D53\u5EA6\u5747\u503C\u7B49\u6743\u62DF\u5408\uFF0C\u6837\u672C\u5148\u5E73\u5747\u6280\u672F\u5B54 OD\uFF0C\u518D\u53CD\u7B97\u4E0A\u677F\u6D53\u5EA6\u5E76\u4E58\u7A00\u91CA\u500D\u6570\u3002</p><p>\u8303\u56F4\u5916\u6216\u65E0\u6CD5\u53CD\u7B97\u7684\u6D53\u5EA6\u7559\u7A7A\uFF0C\u4E0D\u586B\u96F6\u3001\u4E0D\u5916\u63A8\u3002\u66F2\u7EBF\u53EF\u4E3B\u52A8\u5BFC\u51FA SVG\uFF1B\u4FDD\u5B58\u540E\u80FD\u5728\u7EBF\u67E5\u770B\u3001\u8F7D\u5165\u5DE5\u5177\u590D\u6838\u3001\u5BFC\u51FA\u542B\u539F\u8BFB\u6570\u548C\u53C2\u6570\u7684 ZIP\u3002\u53EF\u4E3B\u52A8\u628A\u5DF2\u4FDD\u5B58\u6458\u8981\u8FFD\u52A0\u5230\u539F\u5B9E\u9A8C\u7ED3\u679C\uFF0C\u4FDD\u7559\u5FEB\u7167\u7F16\u53F7\uFF1B\u4E0D\u4F1A\u8986\u76D6\u539F\u6587\u5B57\u6216\u7ED5\u8FC7\u5B8C\u6210\u9501\u5B9A\u3002DeepSeek \u4ECD\u9700\u9884\u89C8\u5E76\u6388\u6743\uFF0C\u4E0D\u66FF\u4F60\u8BA1\u7B97\u6D53\u5EA6\u3002</p><p class="cloud-warning">\u6807\u51C6\u533A\u95F4\u4E0D\u7B49\u4E8E\u7ECF\u8FC7\u9A8C\u8BC1\u7684\u5B9A\u91CF\u9650\u3002R\xB2\u3001\u6B8B\u5DEE\u6216\u56DE\u6536\u7387\u4E0D\u81EA\u52A8\u5224\u5B9A\u5B9E\u9A8C\u5408\u683C\uFF0COD \u6280\u672F\u91CD\u590D\u7684 SD \u4E0D\u662F\u6D53\u5EA6\u4E0D\u786E\u5B9A\u5EA6\uFF1B\u8F6F\u4EF6\u672A\u9A8C\u8BC1\u771F\u5B9E\u8BD5\u5242\u76D2\u6216\u4E34\u5E8A\u7528\u9014\u3002</p>';
    guide.append(elisa);
    const multi = document.createElement("section");
    multi.className = "guide-chapter";
    multi.innerHTML = "<h2>qPCR \u591A\u5185\u53C2\u539F\u59CB Ct \u957F\u8868</h2><p>\u5728 qPCR \u7684\u8F93\u5165\u7C7B\u578B\u9009\u62E9\u201C\u591A\u5185\u53C2\u539F\u59CB Ct\u201D\u3002\u4EC5\u4F7F\u7528\u6279\u91CF\u7248\uFF1B\u586B\u5199 2\u20135 \u4E2A\u5DF2\u9A8C\u8BC1\u5185\u53C2\u53CA\u5404\u81EA\u6548\u7387\uFF0C\u539F\u59CB\u8868\u5934\u4E3A sample_id,group,gene,ct\uFF0C\u53EF\u9009 pair_id,plate_id,well\u3002\u6BCF\u4E2A\u6837\u672C\u5FC5\u987B\u6709\u5168\u90E8\u76EE\u6807\u53CA\u6240\u9009\u5185\u53C2\uFF0C\u7F3A\u5931/\u672A\u6269\u589E\u4E0D\u81EA\u52A8\u63D2\u8865\u3002\u57FA\u56E0\u540D\u533A\u5206\u5927\u5C0F\u5199\u3002</p><p>\u5148\u6309\u6837\u672C\u548C\u57FA\u56E0\u5206\u522B\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u518D\u5BF9\u5404\u5185\u53C2\u7684\u76F8\u5BF9\u91CF\u7B49\u6743\u53D6\u51E0\u4F55\u5747\u503C\uFF1B\u4E0D\u662F\u5BF9 Ct \u672C\u8EAB\u53D6\u51E0\u4F55\u5747\u503C\uFF0C\u4E5F\u4E0D\u6309\u5185\u53C2\u5B54\u6570\u52A0\u6743\u3002\u666E\u901A \u0394Ct/\u0394\u0394Ct \u4F7F\u7528\u6A21\u578B\u6548\u7387 100%\uFF1B\u7B49\u6548\u7387\u6CD5\u7684\u6BCF\u4E2A\u5185\u53C2\u4E0E\u76EE\u6807\u6548\u7387\u76F8\u540C\uFF1B\u4E0D\u540C\u6548\u7387\u9009\u62E9 Pfaffl \u5F62\u5F0F\u7684\u591A\u5185\u53C2\u63A8\u5E7F\u5E76\u9010\u4E2A\u76EE\u6807\u5206\u6790\u3002\u8BE5\u6A21\u5F0F\u4E0D\u628A\u4F20\u7EDF \u0394Ct/\u0394\u0394Ct \u6216\u5355\u4E00\u5185\u53C2\u6548\u7387\u7528\u4E8E\u4E0D\u540C\u6548\u7387\u7ED3\u679C\u3002</p><p>\u5185\u53C2\u914D\u7F6E\u3001\u9010\u57FA\u56E0\u6280\u672F\u5B54\u6570\u548C Ct \u5747\u503C\u53EF\u5728\u7ED3\u679C\u4E0E\u5728\u7EBF\u5FEB\u7167\u6838\u5BF9\uFF0C\u4E3B\u52A8 ZIP \u5305\u542B\u539F\u59CB\u957F\u8868\u3001\u914D\u7F6E\u548C\u6C47\u603B\u3002\u56FE\u5F62\u6BCF\u70B9\u4ECD\u662F\u4E00\u4E2A\u6837\u672C ID\uFF0C\u4E0D\u56E0\u5185\u53C2\u6570\u91CF\u589E\u52A0 n\u3002\u53EF\u586B\u5199\u677F\u6B21/\u5B54\u4F4D\u4F5C\u8FFD\u6EAF\uFF0C\u4F46\u4E0D\u81EA\u52A8\u505A\u8DE8\u677F\u6821\u51C6\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u8BC4\u4F30\u3001\u6548\u7387\u8BEF\u5DEE\u4F20\u64AD\u6216\u663E\u8457\u6027\u68C0\u9A8C\u3002</p>";
    guide.append(multi);
    const continuity = document.createElement("section");
    continuity.className = "guide-chapter";
    continuity.innerHTML = "<h2>\u79BB\u7EBF\u3001ELN\u3001\u5B9E\u65F6\u534F\u4F5C\u4E0E\u670D\u52A1\u5668\u6062\u590D</h2><p>\u201C\u6570\u636E\u4E0E\u5907\u4EFD\u201D\u53EF\u8FDB\u5165\u52A0\u5BC6\u79BB\u7EBF\u5DE5\u4F5C\u533A\u3002\u5148\u5728\u540C\u4E00\u6D4F\u89C8\u5668\u8054\u7F51\u767B\u5F55\u3001\u53E6\u8BBE\u79BB\u7EBF\u5BC6\u7801\uFF0C\u4E3B\u52A8\u9009\u62E9\u79C1\u4EBA\u8BB0\u5F55\u548C\u53EF\u9009\u9644\u4EF6\u7F13\u5B58\uFF1B\u4E4B\u540E\u53EF\u65AD\u7F51\u91CD\u5F00\uFF0C\u7F16\u8F91\u8349\u7A3F\u6216\u65B0\u5EFA\u8BB0\u5F55\uFF0C\u8054\u7F51\u540E\u7528\u539F\u8D26\u53F7\u540C\u6B65\u3002\u4E0D\u540C\u5B57\u6BB5\u81EA\u52A8\u5408\u5E76\uFF0C\u540C\u5B57\u6BB5\u51B2\u7A81\u9700\u660E\u786E\u9009\u62E9\uFF1B\u5FD8\u8BB0\u5BC6\u7801\u6216\u6E05\u7406\u6D4F\u89C8\u5668\u4F1A\u4E22\u5931\u672A\u540C\u6B65\u8D44\u6599\uFF0C\u8BF7\u4E3B\u52A8\u5BFC\u51FA .clvault \u52A0\u5BC6\u526F\u672C\u3002\u7F51\u9875\u7248\u4E0E Windows \u7A97\u53E3\u914D\u7F6E\u72EC\u7ACB\uFF0C\u9700\u5404\u81EA\u9996\u6B21\u542F\u7528\u3002</p><p>\u540C\u9875\u652F\u6301\u5355\u6839\u76EE\u5F55\u3001RO-Crate \u5143\u6570\u636E\u3001Dataset/File \u4E0E\u6587\u4EF6\u54C8\u5E0C\u7684 .eln \u5BFC\u51FA\u53CA\u57FA\u7840\u5BFC\u5165\uFF1B\u4E0D\u662F\u628A\u955C\u6790 ZIP \u6539\u6269\u5C55\u540D\u3002\u5BFC\u5165\u5148\u672C\u673A\u6821\u9A8C\u5E76\u9884\u89C8\uFF0C\u518D\u6388\u6743\u4E0A\u4F20\u4E3A\u65B0\u526F\u672C\u3002\u5916\u90E8 HTML \u4EC5\u5F53\u6587\u5B57\uFF0C\u4E0D\u52A0\u8F7D\u5916\u94FE\uFF1B\u81EA\u5B9A\u4E49\u8BED\u4E49\u4E0E\u5176\u4ED6\u5382\u5546\u539F\u751F\u5386\u53F2/\u6743\u9650\u4E0D\u4FDD\u8BC1\u65E0\u635F\u8F6C\u6362\u3002</p><p>\u201C\u5B9E\u65F6\u534F\u4F5C\u201D\u4ECE\u7A7A\u767D\u521B\u5EFA\u9762\u5411\u6574\u4E2A\u56E2\u961F\u7684\u6587\u5B57\u6587\u6863\uFF0C\u7EA6 2.5 \u79D2\u8F6E\u8BE2\u66F4\u65B0\u3001\u6309\u5B57\u6BB5\u5408\u5E76\u4E0E\u51B2\u7A81\u786E\u8BA4\u3001\u4FDD\u7559\u7248\u672C\u3002\u5B83\u4E0D\u6539\u53D8\u79C1\u4EBA\u7B14\u8BB0\uFF0C\u4E5F\u4E0D\u4F1A\u8BA9\u201C\u56E2\u961F\u4E0E\u8BC4\u9605\u201D\u7684\u51BB\u7ED3\u7A3F\u81EA\u52A8\u53D8\u5316\uFF1B\u4E0D\u662F\u9010\u5B57\u7B26 CRDT\uFF0C\u4E0D\u5171\u4EAB\u539F\u9644\u4EF6\u6216\u539F\u751F\u5206\u6790\uFF0C\u4E0D\u79BB\u7EBF\u6392\u961F\u3002</p><p>\u5B8C\u6574\u670D\u52A1\u5668\u6062\u590D\u7531\u6301\u6709\u670D\u52A1\u5668\u6743\u9650\u7684\u6240\u6709\u8005\u8FD0\u884C\u52A0\u5BC6\u5907\u4EFD\u5DE5\u5177\uFF0C\u5305\u542B\u8D26\u53F7\u3001\u539F\u59CB\u9644\u4EF6\u3001\u5168\u90E8\u4E1A\u52A1\u8868\u3001\u8FD0\u884C\u7248\u672C\u4E0E\u8BA4\u8BC1\u914D\u7F6E\uFF1B\u6062\u590D\u5148\u6821\u9A8C\u5230\u5168\u65B0\u7684\u9694\u79BB\u5E93\uFF0C\u4E0D\u5728\u7F51\u9875\u4E00\u952E\u8986\u76D6\u751F\u4EA7\u3002\u5B83\u4E0D\u540C\u4E8E\u4E2A\u4EBA ZIP \u6216\u5355\u5B9E\u4F53 JSON\uFF0C\u4E0D\u80FD\u6062\u590D\u5C1A\u672A\u4E0A\u4F20\u7684\u672C\u673A\u8349\u7A3F\u3002\u6B63\u5F0F\u5207\u6362\u524D\u4ECD\u9700\u590D\u6838\u6210\u5458/\u5206\u4EAB/\u9080\u8BF7\u6743\u9650\uFF0C\u5E94\u7528\u4E0D\u4F1A\u81EA\u52A8\u56DE\u6EDA\u751F\u4EA7\u3001\u5207\u6362\u57DF\u540D\u6216\u5192\u5145\u5408\u89C4\u8BA4\u8BC1\u3002</p>";
    guide.append(continuity);
    const helpIndex = document.createElement("div");
    helpIndex.className = "guide-index";
    helpIndex.innerHTML = '<label>\u67E5\u627E\u4F7F\u7528\u8BF4\u660E<input type="search" maxlength="120" placeholder="\u4F8B\u5982 qPCR\u3001\u51BB\u5B58\u3001\u79BB\u7EBF"></label><nav aria-label="\u4F7F\u7528\u6307\u5357\u76EE\u5F55"></nav><p class="cloud-status" role="status"></p>';
    const guideSearch = helpIndex.querySelector("input"), guideLinks = helpIndex.querySelector("nav"), guideStatus = helpIndex.querySelector("p");
    const general = document.createElement("section");
    general.className = "guide-chapter guide-start";
    general.innerHTML = "<h2>\u8BB0\u5F55\u4E00\u6B21\u5B9E\u9A8C</h2>";
    const steps = guide.querySelector(":scope > .guide-steps"), warning = guide.querySelector(":scope > .guide-warning");
    steps.before(helpIndex, general);
    general.append(steps, warning, guide.querySelector("#note-analysis-guide"));
    const topics = [...guide.querySelectorAll(":scope > .guide-chapter")].map((section) => {
      const title = section.querySelector("h2");
      title.tabIndex = -1;
      const control = document.createElement("button");
      control.type = "button";
      control.className = "button secondary";
      control.textContent = title.textContent;
      const visit = () => {
        section.scrollIntoView({ block: "start" });
        title.focus({ preventScroll: true });
      };
      control.onclick = visit;
      guideLinks.append(control);
      return { section, control, visit, text: section.textContent.toLocaleLowerCase() };
    });
    const filterGuide = () => {
      const terms = guideSearch.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
      let matched = 0;
      for (const { section, control, text: text2 } of topics) {
        const visible = terms.every((term) => text2.includes(term));
        section.hidden = control.hidden = !visible;
        if (visible) matched++;
      }
      guideStatus.textContent = terms.length ? matched + " \u4E2A\u76F8\u5173\u4E3B\u9898\u3002" : "";
    };
    guideSearch.oninput = filterGuide;
    document.getElementById("note-analysis-guide").addEventListener("click", () => {
      guideSearch.value = "";
      filterGuide();
      topics.find(({ section }) => section === chapter).visit();
    });
    return loadStorage;
  }

  // web/templates.mjs
  var labels = { purpose: "\u5B9E\u9A8C\u76EE\u7684", materials: "\u6750\u6599\u4E0E\u8BD5\u5242", procedure: "\u65B9\u6848\u4E0E\u6B65\u9AA4", results: "\u7ED3\u679C\u8BB0\u5F55\u63D0\u793A", discussion: "\u8BA8\u8BBA\u4E0E\u504F\u5DEE\u63D0\u793A" };
  var kindLabels = { course: "\u8BFE\u7A0B\u5B9E\u9A8C", research: "\u8BFE\u9898\u7814\u7A76", general: "\u5176\u4ED6\u5B9E\u9A8C" };
  var element4 = (id) => document.getElementById(id);
  function node(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function mountTemplates() {
    const page = node("section");
    page.id = "templates-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "templates-title");
    page.innerHTML = '<div class="dialog-header"><div><h1 id="templates-title">\u5B9E\u9A8C\u6A21\u677F\u5E93</h1><p>\u4ECE\u5B9E\u9645\u5B9E\u9A8C\u6D41\u7A0B\u5F00\u59CB\uFF0C\u800C\u4E0D\u662F\u4ECE\u7A7A\u767D\u8BB0\u5F55\u5F00\u59CB\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="cloud-warning">\u5185\u7F6E\u6A21\u677F\u53EA\u63D0\u4F9B\u8BB0\u5F55\u6846\u67B6\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u8BF4\u660E\u4E66\u3002\u4E2A\u4EBA\u6A21\u677F\u4EC5\u81EA\u5DF1\u53EF\u89C1\uFF1B\u5386\u53F2\u8BB0\u5F55\u7ED1\u5B9A\u4F7F\u7528\u5F53\u65F6\u7684\u6A21\u677F\u7248\u672C\uFF0C\u540E\u7EED\u4FEE\u6539\u4E0D\u4F1A\u56DE\u5199\u65E7\u5B9E\u9A8C\u3002\u5FC5\u586B\u5B57\u6BB5\u4EC5\u5728\u201C\u5B8C\u6210\u8BB0\u5F55\u201D\u65F6\u6821\u9A8C\u3002</p><div class="cloud-actions"><button id="template-new" class="button primary" data-optic="create">\u65B0\u5EFA\u4E2A\u4EBA\u6A21\u677F</button><button id="template-import" class="button secondary" data-optic="import">\u5BFC\u5165\u6A21\u677F JSON</button><label><input id="template-show-archived" type="checkbox"> \u663E\u793A\u5DF2\u5F52\u6863\u6A21\u677F</label></div><p id="templates-status" role="status" aria-live="polite"></p><div id="template-catalog" class="template-catalog"></div><form id="template-editor" hidden><h2 id="template-editor-heading">\u7F16\u8F91\u6A21\u677F</h2><p id="template-provenance" class="cloud-status"></p><label id="template-version-label">\u67E5\u770B\u7248\u672C<select id="template-version" aria-label="\u6A21\u677F\u5386\u53F2\u7248\u672C"></select></label><label>\u6A21\u677F\u540D\u79F0<input id="template-title" maxlength="100" required></label><label>\u6A21\u677F\u8BF4\u660E<textarea id="template-description" rows="2" maxlength="1000"></textarea></label><label>\u5B9E\u9A8C\u7C7B\u522B<select id="template-kind"><option value="course">\u8BFE\u7A0B\u5B9E\u9A8C</option><option value="research">\u8BFE\u9898\u7814\u7A76</option><option value="general">\u5176\u4ED6\u5B9E\u9A8C</option></select></label><div id="template-sections" class="template-sections"></div><h3>\u7ED3\u6784\u5316\u5B57\u6BB5\uFF08\u6700\u591A 12 \u4E2A\uFF09</h3><p>\u4F7F\u7528\u72EC\u7ACB\u5B57\u6BB5\u4FDD\u5B58\u6837\u672C\u6279\u6B21\u3001\u5355\u4F4D\u3001\u8D27\u53F7\u7B49\u4FE1\u606F\u3002\u82F1\u6587\u6807\u8BC6\u7528\u4E8E\u4FDD\u5B58\u6570\u636E\uFF0C\u540C\u4E00\u6A21\u677F\u5185\u4E0D\u80FD\u91CD\u590D\u3002</p><div id="template-fields"></div><button id="template-add-field" type="button" class="button secondary">\uFF0B \u6DFB\u52A0\u5B57\u6BB5</button><label>\u68C0\u67E5\u6E05\u5355\uFF08\u6BCF\u884C\u4E00\u9879\uFF0C\u6700\u591A 16 \u9879\uFF1B\u52FE\u9009\u72B6\u6001\u4EC5\u4F5C\u8BB0\u5F55\u63D0\u9192\uFF09<textarea id="template-steps" rows="4" maxlength="2600"></textarea></label><p class="cloud-status">\u6A21\u677F\u4FEE\u6539\u53EA\u5728\u70B9\u51FB\u201C\u4FDD\u5B58\u201D\u540E\u5199\u5165\u3002\u79BB\u5F00\u672C\u9875\u518D\u8FD4\u56DE\u4F1A\u4FDD\u7559\u5F53\u524D\u7F16\u8F91\uFF1B\u5173\u95ED\u7A97\u53E3\u524D\u4ECD\u8BF7\u4FDD\u5B58\u3002</p><div class="cloud-actions"><button id="template-save" class="button primary" type="submit" data-optic="write">\u4FDD\u5B58\u4E2A\u4EBA\u6A21\u677F</button><button id="template-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u5F53\u524D\u6A21\u677F JSON</button></div></form><input id="template-file" type="file" accept=".json,application/json" hidden>';
    document.querySelector("main").append(page);
    const controls = node("div", void 0, "template-search-controls");
    controls.innerHTML = '<label>\u641C\u7D22\u6A21\u677F<input id="template-search" type="search" maxlength="120" placeholder="\u540D\u79F0\u6216\u76F8\u5173\u5173\u952E\u8BCD"></label><label>\u6A21\u677F\u6765\u6E90<select id="template-source"><option value="all">\u5185\u7F6E\u548C\u4E2A\u4EBA</option><option value="builtin">\u5185\u7F6E\u6846\u67B6</option><option value="private">\u4E2A\u4EBA\u6A21\u677F</option></select></label>';
    const resultCount = node("p", void 0, "cloud-status");
    resultCount.setAttribute("role", "status");
    element4("template-catalog").before(controls, resultCount);
    const search = element4("template-search"), source = element4("template-source"), catalogList = element4("template-catalog");
    const navigation = node("button", "\u5B9E\u9A8C\u6A21\u677F", "nav-button");
    navigation.id = "nav-templates";
    navigation.dataset.view = "templates";
    element4("nav-archive").before(navigation);
    const mobile = node("button", "\u5B9E\u9A8C\u6A21\u677F");
    mobile.dataset.view = "templates";
    document.querySelector(".mobile-nav").append(mobile);
    for (const button5 of [navigation, mobile]) button5.onclick = () => window.ColorLensNotebook.openPage("templates").catch((error) => toast(error.message, true));
    const shortcut = node("button", "\u4ECE\u6A21\u677F\u65B0\u5EFA", "button secondary");
    shortcut.type = "button";
    shortcut.onclick = () => window.ColorLensNotebook.openPage("templates").catch((error) => toast(error.message, true));
    element4("note-new").after(shortcut);
    const bindingPanel = node("section");
    bindingPanel.id = "note-template-binding";
    bindingPanel.hidden = true;
    element4("note-structured").before(bindingPanel);
    for (const [key2, title] of Object.entries(labels)) {
      const label = node("label", title), input = node("textarea");
      input.id = "template-section-" + key2;
      input.rows = 3;
      input.maxLength = 6e3;
      label.append(input);
      element4("template-sections").append(label);
    }
    let catalog = null, editing = null, displayed = null, dirty = false, busy = false, serial = 0, catalogRequest = 0;
    const status = (message) => {
      element4("templates-status").textContent = message;
    };
    const safe3 = (operation) => Promise.resolve().then(operation).catch((error) => status(error.message));
    function fieldRow(field2) {
      const row = node("fieldset");
      row.className = "template-field-row";
      row.dataset.templateDefinition = "field";
      row.innerHTML = '<legend>\u6A21\u677F\u5B57\u6BB5</legend><label>\u82F1\u6587\u6807\u8BC6<input data-key="key" maxlength="40" required></label><label>\u663E\u793A\u540D\u79F0<input data-key="label" maxlength="80" required></label><label>\u7C7B\u578B<select data-key="type"><option value="text">\u6587\u672C</option><option value="number">\u6570\u503C</option><option value="date">\u65E5\u671F</option><option value="select">\u4E0B\u62C9\u9009\u9879</option><option value="checkbox">\u52FE\u9009</option></select></label><label>\u5355\u4F4D<input data-key="unit" maxlength="30"></label><label>\u586B\u5199\u8BF4\u660E<input data-key="description" maxlength="240"></label><label>\u4E0B\u62C9\u9009\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09<textarea data-key="options" rows="2" maxlength="2500"></textarea></label><label><input data-key="required" type="checkbox"> \u5B8C\u6210\u8BB0\u5F55\u65F6\u5FC5\u586B</label><button type="button" class="button secondary">\u79FB\u9664\u6B64\u5B57\u6BB5</button>';
      const value = field2 ?? { key: "field_" + ++serial, label: "\u65B0\u5B57\u6BB5", type: "text", unit: "", description: "", options: [], required: false };
      for (const input of row.querySelectorAll("[data-key]")) {
        const current = value[input.dataset.key];
        if (input.type === "checkbox") input.checked = current === true;
        else input.value = Array.isArray(current) ? current.join("\n") : current ?? "";
      }
      row.querySelector("button").onclick = () => {
        row.remove();
        dirty = true;
      };
      element4("template-fields").append(row);
    }
    function definition() {
      return { title: element4("template-title").value, description: element4("template-description").value, kind: element4("template-kind").value, sections: Object.fromEntries(Object.keys(labels).map((key2) => [key2, element4("template-section-" + key2).value])), fields: [...element4("template-fields").children].map((row) => Object.fromEntries([...row.querySelectorAll("[data-key]")].map((input) => [input.dataset.key, input.type === "checkbox" ? input.checked : input.dataset.key === "options" ? input.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) : input.value]))), steps: element4("template-steps").value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) };
    }
    async function canReplace(invoker) {
      if (busy) {
        status("\u6B63\u5728\u5904\u7406\u6A21\u677F\uFF0C\u8BF7\u7A0D\u5019\u3002");
        return false;
      }
      return (!dirty || await confirmWorkspaceAction(page, "\u653E\u5F03\u6A21\u677F\u4FEE\u6539", "\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u5F53\u524D\u6A21\u677F\u4E2D\u5C1A\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u3002", invoker)) && !busy;
    }
    function edit(record, asCopy = false, latest = record?.revision) {
      displayed = record;
      editing = record && !record.builtin && !record.archived && !asCopy && latest === record.revision ? record : null;
      const data = record?.definition ?? { title: "", description: "", kind: "course", sections: {}, fields: [], steps: [] };
      element4("template-editor").hidden = false;
      element4("template-title").value = data.title + (asCopy ? "\uFF08\u526F\u672C\uFF09" : "");
      element4("template-description").value = data.description;
      element4("template-kind").value = data.kind;
      for (const key2 of Object.keys(labels)) element4("template-section-" + key2).value = data.sections[key2] ?? "";
      element4("template-fields").replaceChildren();
      serial = 0;
      for (const field2 of data.fields) fieldRow(field2);
      serial = data.fields.length + 100;
      element4("template-steps").value = data.steps.join("\n");
      element4("template-editor-heading").textContent = editing ? "\u4FEE\u6539\u4E2A\u4EBA\u6A21\u677F" : record ? "\u6A21\u677F\u9884\u89C8\u4E0E\u53E6\u5B58" : "\u65B0\u5EFA\u4E2A\u4EBA\u6A21\u677F";
      element4("template-provenance").textContent = record ? `${record.builtin ? "\u5185\u7F6E\u53C2\u8003" : "\u4E2A\u4EBA\u6A21\u677F"} \xB7 \u7248\u672C ${record.revision} \xB7 SHA-256 ${record.sha256}${record.archived ? " \xB7 \u5DF2\u5F52\u6863\uFF08\u53EA\u80FD\u53E6\u5B58\uFF09" : ""}` : "\u65B0\u6A21\u677F \xB7 \u4FDD\u5B58\u540E\u624D\u5EFA\u7ACB\u7B2C\u4E00\u7248";
      element4("template-version-label").hidden = !record || record.builtin;
      const versions = element4("template-version");
      versions.replaceChildren();
      for (let revision = latest ?? 1; revision >= 1; revision--) {
        const option5 = node("option", "\u7248\u672C " + revision);
        option5.value = revision;
        option5.selected = revision === record?.revision;
        versions.append(option5);
      }
      dirty = false;
      element4("template-editor").scrollIntoView({ block: "start" });
      element4("template-title").focus({ preventScroll: true });
    }
    async function createFrom(record) {
      if (busy) return;
      busy = true;
      try {
        await window.ColorLensNotebook.flush();
        const entry = await request("/api/notebook/create", { data: { template_ref: { id: record.id, revision: record.revision } } });
        await window.ColorLensNotebook.openEntry(entry.id);
      } finally {
        busy = false;
      }
    }
    function renderCatalog() {
      if (!catalog) return;
      const query2 = search.value.trim().toLocaleLowerCase();
      const showArchived = element4("template-show-archived").checked;
      const records = catalog.filter((record) => {
        if (record.archived && !showArchived) return false;
        if (source.value !== "all" && source.value === "builtin" !== record.builtin) return false;
        const { title, description, kind, fields: fields3 } = record.definition;
        return !query2 || [title, description, kindLabels[kind], ...fields3.map((field2) => field2.label)].some((value) => value?.toLocaleLowerCase().includes(query2));
      });
      catalogList.replaceChildren();
      resultCount.textContent = `${records.length} \u5957\u6A21\u677F`;
      if (!records.length) {
        catalogList.append(node("p", query2 ? "\u6CA1\u6709\u5339\u914D\u7684\u6A21\u677F\u3002" : source.value === "private" ? "\u6682\u65E0\u4E2A\u4EBA\u6A21\u677F\u3002\u53EF\u65B0\u5EFA\u3001\u5BFC\u5165\u6216\u4ECE\u5185\u7F6E\u6846\u67B6\u53E6\u5B58\u3002" : "\u6B64\u7B5B\u9009\u6761\u4EF6\u4E0B\u6682\u65E0\u6A21\u677F\u3002", "template-empty"));
      }
      for (const record of records) {
        const { title, description, kind, fields: fields3, steps } = record.definition;
        const article = node("article", void 0, "template-card");
        article.dataset.templateId = record.id;
        const meta = node("small", `${record.builtin ? "\u5185\u7F6E\u6846\u67B6" : "\u4E2A\u4EBA\u6A21\u677F"} \xB7 ${kindLabels[kind]} \xB7 v${record.revision}${record.archived ? " \xB7 \u5DF2\u5F52\u6863" : ""}`, "template-card-meta");
        article.append(meta, node("h2", title));
        if (description) article.append(node("p", description));
        if (fields3.length || steps.length) article.append(node("small", `${fields3.length} \u4E2A\u7ED3\u6784\u5316\u5B57\u6BB5 \xB7 ${steps.length} \u9879\u68C0\u67E5`));
        const actions2 = node("div");
        actions2.className = "cloud-actions";
        const inspect = node("button", record.builtin || record.archived ? "\u9884\u89C8\u6A21\u677F" : "\u67E5\u770B / \u7F16\u8F91", "button secondary");
        inspect.type = "button";
        inspect.onclick = async (event) => {
          if (await canReplace(event.currentTarget)) edit(record);
        };
        actions2.append(inspect);
        if (!record.archived) {
          const use = node("button", "\u4F7F\u7528\u6A21\u677F\u65B0\u5EFA", "button primary");
          use.type = "button";
          use.className += " template-use";
          use.onclick = () => safe3(() => createFrom(record));
          actions2.append(use);
        }
        if (!record.builtin && !record.archived) {
          const archive = node("button", "\u5F52\u6863", "button secondary");
          archive.type = "button";
          archive.onclick = () => safe3(async () => {
            if (!await confirmWorkspaceAction(page, "\u5F52\u6863\u6A21\u677F", "\u5F52\u6863\u540E\uFF0C\u6B64\u6A21\u677F\u5C06\u4ECE\u65B0\u5EFA\u5B9E\u9A8C\u7684\u9009\u9879\u4E2D\u79FB\u9664\u3002\u5DF2\u6709\u5B9E\u9A8C\u548C\u6A21\u677F\u5386\u53F2\u4F1A\u4FDD\u7559\u3002", archive)) return;
            await request("/api/templates/archive", { id: record.id, revision: record.revision });
            await open();
            status("\u5DF2\u5F52\u6863\uFF1B\u65E7\u5B9E\u9A8C\u7684\u6A21\u677F\u6765\u6E90\u4E0D\u4F1A\u6539\u53D8\u3002");
          });
          actions2.append(archive);
        }
        article.append(actions2);
        catalogList.append(article);
      }
    }
    async function open() {
      const ticket = ++catalogRequest;
      const finish = startListLoad(catalogList);
      status("");
      try {
        const { items } = await request("/api/templates");
        if (ticket !== catalogRequest) return;
        catalog = items;
        renderCatalog();
        revealCards(catalogList, ".template-card");
      } catch (error) {
        if (ticket !== catalogRequest) return;
        if (catalog) status("\u663E\u793A\u4E0A\u6B21\u8BFB\u53D6\u7684\u6A21\u677F\u3002");
        throw error;
      } finally {
        if (ticket === catalogRequest) finish();
      }
    }
    search.oninput = renderCatalog;
    source.onchange = renderCatalog;
    element4("template-new").onclick = async (event) => {
      if (await canReplace(event.currentTarget)) edit(null);
    };
    element4("template-show-archived").onchange = renderCatalog;
    element4("template-add-field").onclick = () => {
      if (element4("template-fields").children.length >= 12) {
        status("\u6700\u591A 12 \u4E2A\u5B57\u6BB5\u3002");
        return;
      }
      fieldRow();
      dirty = true;
    };
    element4("template-editor").addEventListener("input", () => {
      dirty = true;
    });
    element4("template-editor").onsubmit = (event) => {
      event.preventDefault();
      safe3(async () => {
        if (busy) return;
        const payload = { definition: definition(), ...editing ? { id: editing.id, revision: editing.revision } : {} };
        busy = true;
        for (const input of element4("template-editor").elements) input.disabled = true;
        try {
          const record = await request("/api/templates/save", payload);
          edit(record);
          await open();
          status("\u4E2A\u4EBA\u6A21\u677F\u5DF2\u4FDD\u5B58\u4E3A\u7248\u672C " + record.revision + "\uFF1B\u65E7\u5B9E\u9A8C\u4FDD\u6301\u539F\u7248\u672C\u3002");
        } finally {
          busy = false;
          for (const input of element4("template-editor").elements) input.disabled = false;
        }
      });
    };
    element4("template-version").onchange = () => safe3(async () => {
      const versions = element4("template-version"), revision = Number(versions.value);
      versions.value = displayed.revision;
      if (!await canReplace(versions)) return;
      const latest = catalog?.find((item) => item.id === displayed.id)?.revision ?? displayed.revision;
      const record = await request("/api/templates/version", { id: displayed.id, revision });
      edit(record, false, latest);
    });
    element4("template-export").onclick = () => saveBlob(new Blob([JSON.stringify({ schema: "colorlens-template-1", definition: definition(), notice: "\u6A21\u677F\u6846\u67B6\uFF0C\u4E0D\u5305\u542B\u5B9E\u9645\u5B9E\u9A8C\u7ED3\u679C\uFF1B\u5BFC\u5165\u540E\u5EFA\u7ACB\u81EA\u5DF1\u7684\u7B2C\u4E00\u7248\u3002" }, null, 2)], { type: "application/json" }), "ColorLens-template.json");
    element4("template-import").onclick = () => {
      if (!busy) element4("template-file").click();
    };
    element4("template-file").onchange = () => safe3(async () => {
      try {
        const file = element4("template-file").files[0];
        if (!file) return;
        if (file.size > 2e5) throw new Error("\u8BF7\u9009\u62E9 200 KB \u4EE5\u5185\u7684\u6A21\u677F JSON\u3002");
        const value = JSON.parse(await file.text());
        if (value.schema !== "colorlens-template-1" || !value.definition) throw new Error("\u4E0D\u662F\u652F\u6301\u7684\u955C\u6790\u6A21\u677F\u6587\u4EF6\u3002");
        if (page.hidden || !await canReplace(element4("template-import"))) return;
        const record = await request("/api/templates/save", { definition: value.definition });
        edit(record);
        await open();
        status("\u5DF2\u5BFC\u5165\u4E3A\u81EA\u5DF1\u7684\u65B0\u6A21\u677F v1\uFF0C\u539F\u5E93\u548C\u8BB0\u5F55\u6CA1\u6709\u88AB\u8986\u76D6\u3002");
      } finally {
        element4("template-file").value = "";
      }
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    function renderNote(entry) {
      bindingPanel.replaceChildren();
      const binding = entry.data.template_binding;
      bindingPanel.hidden = !binding;
      if (!binding) return;
      bindingPanel.append(node("h3", "\u6A21\u677F\u5B57\u6BB5 \xB7 " + binding.definition.title), node("p", `\u4F7F\u7528\u7248\u672C ${binding.revision} \xB7 ${binding.source === "imported" ? "\u5BFC\u5165\u6765\u6E90\uFF0C\u672A\u7ED1\u5B9A\u5F53\u524D\u6A21\u677F\u5E93" : "\u521B\u5EFA\u65F6\u7684\u6A21\u677F\u5FEB\u7167"} \xB7 \u4FEE\u6539\u6A21\u677F\u5E93\u4E0D\u4F1A\u66F4\u65B0\u672C\u8BB0\u5F55`, "cloud-status"));
      const fields3 = node("div");
      fields3.className = "template-note-fields";
      for (const field2 of binding.definition.fields) {
        const label = node("label", field2.label + (field2.unit ? "\uFF08" + field2.unit + "\uFF09" : "") + (field2.required ? " \xB7 \u5B8C\u6210\u65F6\u5FC5\u586B" : ""));
        let input;
        if (field2.type === "select") {
          input = node("select");
          input.append(node("option", "\u8BF7\u9009\u62E9"));
          input.firstChild.value = "";
          for (const value of field2.options) {
            const option5 = node("option", value);
            option5.value = value;
            input.append(option5);
          }
        } else {
          input = node("input");
          input.type = field2.type === "number" ? "number" : field2.type === "date" ? "date" : field2.type === "checkbox" ? "checkbox" : "text";
          if (field2.type === "number") input.step = "any";
          input.maxLength = 500;
        }
        input.dataset.templateField = field2.key;
        input.setAttribute("aria-label", field2.label);
        if (field2.type === "checkbox") input.checked = entry.data.template_values[field2.key] === true;
        else input.value = entry.data.template_values[field2.key] ?? "";
        label.append(input);
        if (field2.description) label.append(node("small", field2.description));
        fields3.append(label);
      }
      bindingPanel.append(fields3);
      if (binding.definition.steps.length) bindingPanel.append(node("h3", "\u5B9E\u9A8C\u68C0\u67E5\u6E05\u5355\uFF08\u63D0\u9192\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u64CD\u4F5C\u8BB0\u5F55\uFF09"));
      for (const [index, step] of binding.definition.steps.entries()) {
        const label = node("label", step);
        label.className = "template-step";
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.dataset.templateStep = index;
        checkbox.checked = entry.data.template_checks[index] === true;
        label.prepend(checkbox);
        bindingPanel.append(label);
      }
    }
    function readNote(entry) {
      if (!entry?.data.template_binding) return {};
      return { template_binding: entry.data.template_binding, template_values: Object.fromEntries([...bindingPanel.querySelectorAll("[data-template-field]")].map((input) => [input.dataset.templateField, input.type === "checkbox" ? input.checked : input.value])), template_checks: [...bindingPanel.querySelectorAll("[data-template-step]")].map((input) => input.checked) };
    }
    return { open, renderNote, readNote };
  }

  // web/teams.mjs
  var element5 = (id) => document.getElementById(id);
  var roleNames = { owner: "\u8D1F\u8D23\u4EBA", editor: "\u7F16\u8F91\u8005", reviewer: "\u8BC4\u9605\u8005", viewer: "\u53EA\u8BFB\u6210\u5458" };
  var statusNames = { pending: "\u5F85\u8BC4\u9605", changes_requested: "\u9700\u4FEE\u6539", approved: "\u5DF2\u901A\u8FC7\u8BC4\u9605", withdrawn: "\u5DF2\u64A4\u56DE" };
  var fieldNames = { title: "\u5B9E\u9A8C\u6807\u9898", date: "\u5B9E\u9A8C\u65E5\u671F", project: "\u539F\u8BFE\u7A0B / \u8BFE\u9898", operator: "\u8BB0\u5F55\u7684\u64CD\u4F5C\u8005", kind: "\u5B9E\u9A8C\u7C7B\u522B", tags: "\u6807\u7B7E", purpose: "\u76EE\u7684", materials: "\u6750\u6599", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA", body: "\u6B63\u6587", template_fields: "\u7ED3\u6784\u5316\u5B57\u6BB5" };
  function node2(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option(value, label) {
    const result = node2("option", label);
    result.value = value;
    return result;
  }
  function button(label, action, className = "button secondary") {
    const result = node2("button", label, className);
    result.type = "button";
    result.onclick = action;
    return result;
  }
  function roleSelect(value) {
    const select = node2("select");
    for (const role of ["editor", "reviewer", "viewer"]) select.append(option(role, roleNames[role]));
    select.value = value;
    return select;
  }
  function mountTeams() {
    const page = node2("section");
    page.id = "teams-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "teams-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="teams-title">\u56E2\u961F\u4E0E\u8BC4\u9605</h1><p>\u79C1\u4EBA\u8BB0\u5F55\u4E0D\u81EA\u52A8\u516C\u5F00\uFF1B\u4E3B\u52A8\u63D0\u4EA4\u6587\u5B57\u526F\u672C\uFF0C\u6309\u7248\u672C\u8BA8\u8BBA\u3002</p></div><a class="button secondary" href="#notebook">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div>
    <p class="cloud-warning">\u7F16\u8F91\u8005\u63D0\u4EA4\u81EA\u5DF1\u7684\u7B14\u8BB0\uFF0C\u8BC4\u9605\u8005\u7ED9\u51FA\u610F\u89C1\uFF0C\u53EA\u8BFB\u6210\u5458\u4EC5\u67E5\u770B\u3002\u539F\u9644\u4EF6\u3001\u6B63\u6587\u56FE\u7247\u3001AI \u8349\u7A3F\u548C\u4FEE\u6539\u5386\u53F2\u4E0D\u5171\u4EAB\uFF1B\u8BC4\u9605\u901A\u8FC7\u4E0D\u9501\u5B9A\u79C1\u4EBA\u539F\u4EF6\uFF0C\u4E5F\u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u3002\u56E2\u961F\u5185\u7684\u6587\u5B57\u53EF\u88AB\u590D\u5236\uFF0C\u64A4\u56DE\u6216\u79FB\u9664\u6210\u5458\u4E0D\u80FD\u6536\u56DE\u5DF2\u590D\u5236\u5185\u5BB9\u3002</p>
    <p id="teams-status" class="cloud-status" role="status" aria-live="polite"></p>
    <div id="team-inbox"></div><div class="team-grid"><form id="team-create-form"><h2>\u521B\u5EFA\u56E2\u961F</h2><label>\u56E2\u961F\u540D\u79F0<input id="team-name" maxlength="100" required></label><button class="button primary">\u521B\u5EFA\u56E2\u961F</button></form><section><h2>\u6211\u7684\u56E2\u961F</h2><label>\u9009\u62E9\u56E2\u961F<select id="team-select"><option value="">\u8BF7\u9009\u62E9\u56E2\u961F</option></select></label><button id="teams-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u56E2\u961F\u4E0E\u9080\u8BF7</button>
      <div id="team-selection-error" class="spectral-form-error" hidden><p role="alert"></p><button id="team-selection-retry" type="button" class="button secondary" data-optic="sync">\u91CD\u8BD5\u8BFB\u53D6\u56E2\u961F</button></div></section></div>
    <section id="team-detail" hidden><h2 id="team-heading"></h2><p id="team-role"></p><details><summary>\u6210\u5458\u4E0E\u9080\u8BF7</summary><div id="team-members"></div><form id="team-invite-form" hidden><h3>\u9080\u8BF7\u5DF2\u9A8C\u8BC1\u90AE\u7BB1\u7684\u7528\u6237</h3><p>\u9080\u8BF7\u5728\u5BF9\u65B9\u7684\u201C\u56E2\u961F\u4E0E\u8BC4\u9605\u201D\u9875\u9762\u51FA\u73B0\uFF0C7 \u5929\u6709\u6548\uFF0C\u4E0D\u53D1\u9001\u90AE\u4EF6\u3002\u65B0\u7528\u6237\u4ECD\u9700\u5148\u6309\u5B9E\u9A8C\u5BA4\u6CE8\u518C\u9080\u8BF7\u5236\u521B\u5EFA\u8D26\u53F7\uFF0C\u56E2\u961F\u9080\u8BF7\u4E0D\u7B49\u4E8E\u6CE8\u518C\u9080\u8BF7\u7801\u3002</p><label>\u5BF9\u65B9\u90AE\u7BB1<input id="team-invite-email" type="email" maxlength="254" required></label><label>\u56E2\u961F\u89D2\u8272<select id="team-invite-role"><option value="editor">\u7F16\u8F91\u8005</option><option value="reviewer">\u8BC4\u9605\u8005</option><option value="viewer">\u53EA\u8BFB\u6210\u5458</option></select></label><button class="button secondary">\u521B\u5EFA\u56E2\u961F\u9080\u8BF7</button></form><div id="team-pending-invites"></div></details>
    <form id="team-project-form" hidden><h3>\u65B0\u5EFA\u9879\u76EE</h3><label>\u9879\u76EE\u540D\u79F0<input id="team-project-title" maxlength="100" required></label><label>\u9879\u76EE\u8BF4\u660E<textarea id="team-project-description" rows="2" maxlength="2000"></textarea></label><button class="button secondary">\u65B0\u5EFA\u9879\u76EE</button></form>
    <label>\u9879\u76EE\u7B5B\u9009<select id="team-project-filter"><option value="">\u5168\u90E8\u9879\u76EE</option></select></label><p id="team-project-description-view"></p><div class="cloud-actions"><button id="team-new-submission" type="button" class="button primary" hidden data-optic="create">\u63D0\u4EA4\u6211\u7684\u5B9E\u9A8C\u6587\u5B57</button></div>
    <form id="team-submit-form" hidden><h3 id="team-submit-heading">\u4E3B\u52A8\u63D0\u4EA4\u6587\u5B57\u526F\u672C</h3><p>\u4EC5\u63D0\u4EA4\u4E0B\u65B9\u9884\u89C8\uFF1B\u5F15\u7528\u4E0D\u4F1A\u968F\u539F\u7B14\u8BB0\u81EA\u52A8\u66F4\u65B0\u3002\u6BCF\u6B21\u53D1\u5E03\u65B0\u7248\u672C\u4F1A\u91CD\u7F6E\u4E3A\u201C\u5F85\u8BC4\u9605\u201D\u3002</p><label>\u76EE\u6807\u56E2\u961F\u9879\u76EE<select id="team-submit-project" required></select></label><div id="team-note-picker"><label>\u641C\u7D22\u81EA\u5DF1\u7684\u5B9E\u9A8C<input id="team-note-query" maxlength="200" type="search"></label><button id="team-find-notes" type="button" class="button secondary" data-optic="find">\u641C\u7D22\u5DF2\u4FDD\u5B58\u7B14\u8BB0</button><label>\u7B14\u8BB0\uFF08\u6700\u591A\u663E\u793A\u524D 40 \u6761\uFF0C\u8BF7\u7528\u6807\u9898\u7F29\u5C0F\u8303\u56F4\uFF09<select id="team-submit-note" required></select></label></div><button id="team-preview" type="button" class="button secondary" data-optic="image">\u9884\u89C8\u5C06\u63D0\u4EA4\u7684\u6587\u5B57</button><div id="team-preview-content"></div><label class="cloud-consent"><input id="team-consent" type="checkbox"> \u6211\u6709\u6743\u5C06\u4EE5\u4E0A\u6587\u5B57\u63D0\u4EA4\u7ED9\u5F53\u524D\u56E2\u961F\u7684\u6240\u6709\u6210\u5458\uFF0C\u5E76\u4E86\u89E3\u56E2\u961F\u89D2\u8272\u4E0E\u6210\u5458\u4ECA\u540E\u53EF\u80FD\u53D8\u66F4\u3002</label><div class="cloud-actions"><button id="team-publish" class="button primary" disabled data-optic="send">\u786E\u8BA4\u63D0\u4EA4\u6587\u5B57\u526F\u672C</button><button id="team-cancel-submit" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <section class="team-review-queue" aria-labelledby="team-submissions-heading"><h3 id="team-submissions-heading">\u9879\u76EE\u63D0\u4EA4</h3><div id="team-review-filters" role="group" aria-label="\u7B5B\u9009\u8BC4\u9605\u72B6\u6001"></div><p id="team-review-count" class="cloud-status" role="status"></p><div id="team-submissions"></div></section>
    <section id="team-record" hidden><div class="dialog-header"><h2 id="team-record-title"></h2><button id="team-record-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u63D0\u4EA4</button></div><p id="team-record-meta"></p><label id="team-version-label">\u67E5\u770B\u63D0\u4EA4\u7248\u672C<select id="team-version"></select></label><div id="team-record-content"></div><div class="cloud-actions"><button id="team-update" type="button" class="button secondary" hidden>\u4ECE\u6211\u7684\u539F\u7B14\u8BB0\u53D1\u5E03\u65B0\u7248\u672C</button></div><form id="team-comment-form" hidden><label>\u8BC4\u8BED / \u64A4\u56DE\u8BF4\u660E\uFF08\u6700\u591A 2000 \u5B57\uFF0C\u6309\u6240\u793A\u7248\u672C\u4FDD\u5B58\uFF09<textarea id="team-comment" rows="4" maxlength="2000" required></textarea></label><div class="cloud-actions"><button id="team-comment-send" class="button secondary" type="submit" data-optic="send">\u6DFB\u52A0\u8BC4\u8BBA</button><button id="team-review-changes" type="button" class="button secondary" hidden>\u8981\u6C42\u4FEE\u6539</button><button id="team-review-approve" type="button" class="button primary" hidden>\u901A\u8FC7\u8BC4\u9605</button><button id="team-withdraw" type="button" class="button secondary" hidden>\u64A4\u56DE\u6B64\u63D0\u4EA4</button></div></form><h3>\u6309\u7248\u672C\u4FDD\u7559\u7684\u52A8\u6001</h3><div id="team-events"></div></section></section>`;
    document.querySelector("main").append(page);
    const navigation = button("\u56E2\u961F\u4E0E\u8BC4\u9605", () => window.ColorLensNotebook.openPage("teams").catch((error) => toast(error.message, true)), "nav-button");
    navigation.id = "nav-teams";
    navigation.dataset.view = "teams";
    element5("nav-archive").before(navigation);
    const mobile = button("\u56E2\u961F\u4E0E\u8BC4\u9605", navigation.onclick);
    mobile.dataset.view = "teams";
    document.querySelector(".mobile-nav").append(mobile);
    const teamSelect = element5("team-select"), teamDetail = element5("team-detail"), teamInbox = element5("team-inbox");
    const teamCreate = element5("team-create-form"), teamRefresh = element5("teams-refresh");
    const selectionError = element5("team-selection-error"), selectionRetry = element5("team-selection-retry");
    let current = null, record = null, prepared = null, updating = null, userId = null, dirty = false, displayedVersion = null;
    let reviewFilter = "all";
    let selectionLoad = null, teamListLoad = null;
    const status = (value) => {
      element5("teams-status").textContent = value;
    };
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u56E2\u961F\u4E0E\u8BC4\u9605\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    function markCurrentSubmission() {
      for (const card of element5("team-submissions").querySelectorAll("[data-submission-id]")) {
        const control = card.querySelector("button");
        if (card.dataset.submissionId === record?.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function clearPrepared() {
      prepared = null;
      element5("team-consent").checked = false;
      element5("team-publish").disabled = true;
      element5("team-preview-content").replaceChildren();
    }
    function renderText(target, snapshot) {
      target.replaceChildren();
      if (!snapshot) {
        target.append(node2("p", "\u5DF2\u64A4\u56DE\uFF1A\u4E0D\u518D\u663E\u793A\u63D0\u4EA4\u6B63\u6587\u6216\u5386\u53F2\u7248\u672C\u3002\u56E2\u961F\u5185\u5DF2\u590D\u5236\u7684\u5185\u5BB9\u65E0\u6CD5\u8FDC\u7A0B\u6536\u56DE\u3002"));
        return;
      }
      target.append(node2("p", snapshot.notice, "cloud-warning"), node2("p", `\u79C1\u4EBA\u539F\u4EF6\u7248\u672C ${snapshot.source_revision} \xB7 \u63D0\u4EA4\u4E8E ${snapshot.submitted_at}`));
      for (const [key2, value] of Object.entries(snapshot.data)) {
        if (value === "" || value === null || value === void 0) continue;
        target.append(node2("h3", fieldNames[key2] ?? key2), node2("pre", key2 === "template_fields" ? value.map((field2) => `${field2.label}${field2.unit ? "\uFF08" + field2.unit + "\uFF09" : ""}\uFF1A${String(field2.value)}`).join("\n") : Array.isArray(value) ? value.join("\u3001") : String(value)));
      }
    }
    function renderSubmissions() {
      const target = element5("team-submissions"), projectId = element5("team-project-filter").value;
      const projects = new Map(current.projects.map((project) => [project.id, project]));
      const items = current.submissions.filter((item) => !projectId || item.project_id === projectId);
      const filtered = items.filter((item) => reviewFilter === "all" || item.status === reviewFilter);
      element5("team-project-description-view").textContent = projects.get(projectId)?.description || "";
      element5("team-review-count").textContent = `\u663E\u793A ${filtered.length} \u4EFD\u63D0\u4EA4\uFF0C\u5171 ${items.length} \u4EFD\u3002`;
      const filters = element5("team-review-filters");
      filters.replaceChildren();
      for (const [key2, title] of Object.entries({ all: "\u5168\u90E8", ...statusNames })) {
        const count = key2 === "all" ? items.length : items.filter((item) => item.status === key2).length;
        const control = button(title + " " + count, () => {
          reviewFilter = key2;
          renderSubmissions();
          filters.querySelector("[aria-pressed=true]").focus();
        });
        control.setAttribute("aria-pressed", String(reviewFilter === key2));
        filters.append(control);
      }
      target.replaceChildren();
      for (const item of filtered) {
        const article = node2("article", void 0, "team-submission");
        article.dataset.submissionId = item.id;
        const label = node2("span", statusNames[item.status], "team-review-badge");
        label.dataset.status = item.status;
        const summary = node2("div");
        summary.append(node2("h4", item.title), node2("small", `${projects.get(item.project_id)?.title ?? "\u9879\u76EE"} \xB7 ${memberName(item.owner)} \xB7 v${item.version}`));
        const canReview = ["owner", "reviewer"].includes(current.role) && item.owner !== userId && item.status === "pending";
        const open2 = button(canReview ? "\u67E5\u770B\u5E76\u8BC4\u9605" : "\u5728\u7EBF\u67E5\u770B", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadRecord(item.id), element5("team-record-title"));
        });
        article.append(label, summary, open2);
        target.append(article);
      }
      if (!filtered.length) {
        const empty = node2("div", void 0, "empty-result team-empty-queue");
        empty.append(node2("p", items.length ? "\u6CA1\u6709\u7B26\u5408\u6B64\u72B6\u6001\u7684\u63D0\u4EA4\u3002" : "\u6B64\u9879\u76EE\u8FD8\u6CA1\u6709\u63D0\u4EA4\u3002"));
        if (items.length) empty.append(button("\u67E5\u770B\u5168\u90E8\u72B6\u6001", () => {
          reviewFilter = "all";
          renderSubmissions();
          filters.querySelector("[aria-pressed=true]").focus();
        }));
        target.append(empty);
      }
      markCurrentSubmission();
    }
    function memberName(id) {
      return (current.members.find((member) => member.id === id)?.name ?? "\u5DF2\u79FB\u9664\u6210\u5458") + " \xB7 " + id.slice(0, 8);
    }
    async function loadTeam(id, signal) {
      status("\u6B63\u5728\u8BFB\u53D6\u56E2\u961F\u4E0E\u8BC4\u9605\u2026");
      const finishLoading = startListLoad(element5("team-submissions"));
      let result;
      try {
        result = await request("/api/teams/detail", { team_id: id }, { signal });
        signal?.throwIfAborted();
      } finally {
        finishLoading();
      }
      if (current?.id !== result.id) reviewFilter = "all";
      current = result;
      record = null;
      dirty = false;
      clearPrepared();
      element5("team-detail").hidden = false;
      element5("team-record").hidden = true;
      element5("team-submit-form").hidden = true;
      element5("team-select").value = id;
      renderTeam();
      status("\u56E2\u961F\u8D44\u6599\u5DF2\u8BFB\u53D6\uFF1B\u53EA\u5305\u542B\u4E3B\u52A8\u63D0\u4EA4\u7684\u6587\u5B57\u3002");
    }
    function finishSelection() {
      selectionLoad = null;
      teamSelect.value = current?.id ?? "";
      teamDetail.hidden = !current;
      teamDetail.inert = teamCreate.inert = teamInbox.inert = teamRefresh.disabled = false;
    }
    function leave() {
      selectionError.hidden = true;
      if (!selectionLoad) return;
      selectionLoad.controller.abort();
      finishSelection();
    }
    async function selectTeam(id) {
      selectionLoad?.controller.abort();
      const controller = new AbortController();
      selectionLoad = { id, controller };
      teamSelect.value = id;
      teamDetail.hidden = current?.id !== id;
      teamDetail.inert = teamCreate.inert = teamInbox.inert = teamRefresh.disabled = true;
      selectionError.hidden = true;
      try {
        await loadTeam(id, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        status("\u56E2\u961F\u8BE6\u60C5\u672A\u80FD\u8F7D\u5165\u3002");
        selectionError.querySelector("[role=alert]").textContent = "\u672A\u80FD\u8BFB\u53D6\u56E2\u961F\u8BE6\u60C5\u3002" + error.message;
        selectionRetry.onclick = () => {
          const trigger = teamSelect.parentElement.querySelector(".spectral-select-trigger");
          (trigger ?? teamSelect).focus({ preventScroll: true });
          void selectTeam(id);
        };
        selectionError.hidden = false;
      } finally {
        if (selectionLoad?.controller === controller) finishSelection();
      }
    }
    function renderTeam() {
      element5("team-heading").textContent = current.name;
      element5("team-role").textContent = "\u6211\u7684\u89D2\u8272\uFF1A" + roleNames[current.role] + "\u3002\u540C\u540D\u7528\u6237\u7528\u72EC\u7ACB\u8D26\u53F7\u7F16\u53F7\u533A\u5206\uFF0C\u5E73\u53F0\u7BA1\u7406\u5458\u5E76\u4E0D\u81EA\u52A8\u83B7\u5F97\u56E2\u961F\u8BBF\u95EE\u6743\u9650\u3002";
      const owner = current.role === "owner", editor = ["owner", "editor"].includes(current.role);
      element5("team-invite-form").hidden = !owner;
      element5("team-project-form").hidden = !editor;
      element5("team-new-submission").hidden = !editor || !current.projects.length;
      const members = element5("team-members");
      members.replaceChildren();
      for (const member of current.members) {
        const row = node2("div", void 0, "team-member");
        row.append(node2("span", `${memberName(member.id)} \xB7 ${roleNames[member.role]}${member.disabled ? " \xB7 \u8D26\u53F7\u5DF2\u505C\u7528" : ""}`));
        if (owner && member.role !== "owner") {
          const select = roleSelect(member.role);
          select.setAttribute("aria-label", "\u6210\u5458\u89D2\u8272 " + member.id.slice(0, 8));
          row.append(select, button("\u4FDD\u5B58\u89D2\u8272", () => run(async () => {
            await request("/api/teams/member", { team_id: current.id, user_id: member.id, role: select.value });
            await loadTeam(current.id);
            status("\u89D2\u8272\u5DF2\u66F4\u65B0\uFF0C\u540E\u7EED\u8BF7\u6C42\u7ACB\u5373\u6309\u65B0\u89D2\u8272\u9274\u6743\u3002");
          })), button("\u79FB\u9664\u6210\u5458", () => run(async () => {
            const team = current;
            if (!await confirmWorkspaceAction(page, "\u79FB\u9664\u6210\u5458", "\u8BE5\u6210\u5458\u5C06\u5931\u53BB\u56E2\u961F\u8BBF\u95EE\u6743\u9650\u3002\u5BF9\u65B9\u5DF2\u4FDD\u5B58\u7684\u526F\u672C\u4ECD\u7531\u5BF9\u65B9\u6301\u6709\u3002") || current !== team) return;
            await request("/api/teams/member", { team_id: team.id, user_id: member.id, role: "remove" });
            await loadTeam(team.id);
          })));
        }
        members.append(row);
      }
      const pending = element5("team-pending-invites");
      pending.replaceChildren();
      for (const invite of current.invites) {
        const row = node2("p", `${invite.email} \xB7 ${roleNames[invite.role]} \xB7 \u5230\u671F ${new Date(invite.expires * 1e3).toLocaleDateString()}`);
        row.append(button("\u53D6\u6D88\u9080\u8BF7", () => run(async () => {
          await request("/api/teams/cancel", { team_id: current.id, invite_id: invite.id });
          await loadTeam(current.id);
        })));
        pending.append(row);
      }
      for (const id of ["team-project-filter", "team-submit-project"]) {
        const select = element5(id), old = select.value;
        select.replaceChildren();
        if (id === "team-project-filter") select.append(option("", "\u5168\u90E8\u9879\u76EE"));
        for (const project of current.projects) select.append(option(project.id, project.title));
        if ([...select.options].some((item) => item.value === old)) select.value = old;
      }
      renderSubmissions();
    }
    async function open(signal) {
      leave();
      const load = {};
      teamListLoad = load;
      teamSelect.disabled = true;
      try {
        const result = await request("/api/teams", void 0, { signal });
        signal?.throwIfAborted();
        if (teamListLoad !== load) return;
        userId = result.user_id;
        teamSelect.replaceChildren(option("", "\u8BF7\u9009\u62E9\u56E2\u961F"));
        for (const team of result.items) teamSelect.append(option(team.id, team.name + " \xB7 " + roleNames[team.role]));
        if (current) teamSelect.value = current.id;
        teamInbox.replaceChildren();
        for (const invite of result.invites) {
          const row = node2("p", `\u56E2\u961F\u9080\u8BF7\uFF1A${invite.name} \xB7 ${roleNames[invite.role]} \xB7 7 \u5929\u5185\u63A5\u53D7`);
          row.append(button("\u63A5\u53D7\u9080\u8BF7", async (event) => {
            if (await mayReplace(event.currentTarget)) run(async () => {
              await request("/api/teams/accept", { invite_id: invite.id });
              dirty = false;
              await open();
              await loadTeam(invite.team_id);
            });
          }));
          teamInbox.append(row);
        }
        if (current && !result.items.some((team) => team.id === current.id)) {
          current = null;
          record = null;
          teamDetail.hidden = true;
          status("\u539F\u56E2\u961F\u5DF2\u4E0D\u53EF\u8BBF\u95EE\uFF0C\u9875\u9762\u4E2D\u7684\u56E2\u961F\u5185\u5BB9\u5DF2\u6536\u8D77\u3002");
        } else if (current && !dirty) await loadTeam(current.id, signal);
        else status("\u9009\u62E9\u56E2\u961F\uFF0C\u6216\u521B\u5EFA\u65B0\u7684\u5B9E\u9A8C\u5BA4\u56E2\u961F\u3002\u56E2\u961F\u9080\u8BF7\u4E0D\u4F1A\u53D1\u9001\u90AE\u4EF6\u3002");
      } finally {
        if (teamListLoad === load) teamSelect.disabled = false;
      }
    }
    async function loadRecord(id, version) {
      const value = await request("/api/teams/submission", { id, ...version ? { version } : {} });
      record = value;
      dirty = false;
      element5("team-comment").value = "";
      element5("team-record").hidden = false;
      element5("team-record-title").textContent = value.title;
      element5("team-record-title").tabIndex = -1;
      markCurrentSubmission();
      const displayed = version ?? value.version, latest = displayed === value.version, active = value.status !== "withdrawn";
      displayedVersion = displayed;
      element5("team-record-meta").textContent = `${statusNames[value.status]} \xB7 \u5F53\u524D\u63D0\u4EA4 v${value.version} \xB7 \u6B63\u5728\u67E5\u770B v${displayed} \xB7 SHA-256 ${value.sha256 ?? "\u5DF2\u64A4\u56DE"}`;
      const select = element5("team-version");
      select.replaceChildren();
      for (const item of value.versions) select.append(option(item.version, "\u7248\u672C " + item.version + " \xB7 " + item.created_at));
      select.value = String(displayed);
      element5("team-version-label").hidden = !active;
      renderText(element5("team-record-content"), value.snapshot);
      const own = value.owner === userId, owner = current.role === "owner", comment = ["owner", "editor", "reviewer"].includes(current.role), review = ["owner", "reviewer"].includes(current.role) && !own;
      element5("team-comment-form").hidden = !active || !latest || !(comment || own);
      element5("team-comment-send").hidden = !comment;
      element5("team-review-changes").hidden = element5("team-review-approve").hidden = !review;
      element5("team-withdraw").hidden = !(own || owner);
      element5("team-update").hidden = !own || !active || !latest || !["owner", "editor"].includes(current.role);
      const timeline = node2("ol", void 0, "review-timeline");
      for (const event of [...value.events].reverse()) {
        const entry = node2("li"), time = node2("time", new Date(event.created_at).toLocaleString("zh-CN"));
        time.dateTime = event.created_at;
        entry.append(
          node2("strong", `v${event.version} \xB7 ${statusNames[event.kind] ?? (event.kind === "submit" ? "\u63D0\u4EA4" : "\u8BC4\u8BBA")}`),
          node2("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8)),
          time,
          node2("p", event.text)
        );
        timeline.append(entry);
      }
      element5("team-events").replaceChildren(timeline);
      element5("team-record").scrollIntoView({ block: "start" });
      status("\u6B63\u5728\u67E5\u770B\u56E2\u961F\u6587\u5B57\u526F\u672C\uFF1B\u6CA1\u6709\u8BFB\u53D6\u539F\u9644\u4EF6\u6216 AI\u3002");
    }
    async function findNotes() {
      const result = await request("/api/notebook?" + new URLSearchParams({ q: element5("team-note-query").value, offset: "0" }));
      const select = element5("team-submit-note");
      select.replaceChildren(option("", "\u8BF7\u9009\u62E9\u7B14\u8BB0"));
      for (const entry of result.entries) select.append(option(entry.id, entry.data.title + " \xB7 \u539F\u4EF6 v" + entry.revision));
      clearPrepared();
      status("\u8BFB\u53D6\u4E86 " + result.entries.length + " / " + result.total + " \u6761\u7B26\u5408\u6761\u4EF6\u7684\u5DF2\u4FDD\u5B58\u7B14\u8BB0\u3002");
    }
    async function beginSubmit(update = null) {
      updating = update;
      clearPrepared();
      element5("team-submit-form").hidden = false;
      element5("team-submit-heading").textContent = update ? "\u5411\u540C\u4E00\u9879\u76EE\u53D1\u5E03\u65B0\u7248\u672C" : "\u4E3B\u52A8\u63D0\u4EA4\u6587\u5B57\u526F\u672C";
      element5("team-note-picker").hidden = Boolean(update);
      element5("team-submit-note").required = !update;
      element5("team-submit-project").disabled = Boolean(update);
      if (update) element5("team-submit-project").value = update.project_id;
      else {
        if (element5("team-project-filter").value) element5("team-submit-project").value = element5("team-project-filter").value;
        await findNotes();
      }
      element5("team-submit-form").scrollIntoView({ block: "start" });
    }
    teamRefresh.onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    teamSelect.onchange = async () => {
      const id = teamSelect.value;
      teamSelect.value = selectionLoad?.id ?? current?.id ?? "";
      if (!await mayReplace(teamSelect) || page.hidden) return;
      if (id) {
        await selectTeam(id);
        return;
      }
      leave();
      current = null;
      record = null;
      dirty = false;
      teamSelect.value = "";
      teamDetail.hidden = true;
    };
    element5("team-create-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/teams/create", { name: element5("team-name").value });
      element5("team-create-form").reset();
      dirty = false;
      await open();
      await loadTeam(result.id);
    });
    element5("team-invite-form").onsubmit = (event) => run.submit(event, async () => {
      await request("/api/teams/invite", { team_id: current.id, email: element5("team-invite-email").value, role: element5("team-invite-role").value });
      element5("team-invite-form").reset();
      await loadTeam(current.id);
      status("\u5DF2\u521B\u5EFA\u56E2\u961F\u5185\u9080\u8BF7\uFF1B\u5BF9\u65B9\u767B\u5F55\u540E\u8FDB\u5165\u201C\u56E2\u961F\u4E0E\u8BC4\u9605\u201D\u63A5\u53D7\uFF0C\u4E0D\u4F1A\u53D1\u9001\u90AE\u4EF6\u3002");
    });
    element5("team-project-form").onsubmit = (event) => run.submit(event, async () => {
      const created = await request("/api/teams/project", { team_id: current.id, title: element5("team-project-title").value, description: element5("team-project-description").value });
      element5("team-project-form").reset();
      await loadTeam(current.id);
      element5("team-project-filter").value = created.id;
      renderSubmissions();
    });
    element5("team-project-filter").onchange = () => {
      reviewFilter = "all";
      renderSubmissions();
    };
    element5("team-new-submission").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => beginSubmit());
    };
    element5("team-update").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => beginSubmit(record));
    };
    element5("team-find-notes").onclick = () => run(findNotes);
    for (const id of ["team-submit-note", "team-submit-project"]) element5(id).onchange = clearPrepared;
    element5("team-preview").onclick = () => run(async () => {
      prepared = await request("/api/teams/preview", { project_id: element5("team-submit-project").value, entry_id: updating?.source_id ?? element5("team-submit-note").value });
      element5("team-consent").checked = false;
      element5("team-publish").disabled = true;
      renderText(element5("team-preview-content"), prepared.snapshot);
      status("\u8BF7\u6838\u5BF9\u9884\u89C8\u6587\u5B57\uFF0C\u786E\u8BA4\u540E\u518D\u63D0\u4EA4\u3002");
    });
    element5("team-consent").onchange = () => {
      element5("team-publish").disabled = !prepared || !element5("team-consent").checked;
    };
    element5("team-cancel-submit").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clearPrepared();
      updating = null;
      element5("team-submit-form").hidden = true;
      dirty = false;
    };
    element5("team-submit-form").onsubmit = (event) => run.submit(event, async () => {
      if (!prepared || !element5("team-consent").checked) throw new Error("\u8BF7\u5148\u9884\u89C8\u5E76\u786E\u8BA4\u672C\u6B21\u63D0\u4EA4\u3002");
      const saved = await request("/api/teams/submit", { ...updating ? { id: updating.id, revision: updating.revision } : {}, entry_id: prepared.entry_id, entry_revision: prepared.entry_revision, project_id: element5("team-submit-project").value, consent: true });
      await loadTeam(current.id);
      await loadRecord(saved.id);
      status("\u6587\u5B57\u526F\u672C\u5DF2\u63D0\u4EA4\uFF1B\u79C1\u4EBA\u7B14\u8BB0\u4E0E\u539F\u59CB\u6587\u4EF6\u4FDD\u6301\u79C1\u6709\u3002");
    });
    async function recordAction(action, decision) {
      const submission = record, team = current, comment = element5("team-comment").value;
      if (action === "withdraw" && !await confirmWorkspaceAction(page, "\u64A4\u56DE\u56E2\u961F\u63D0\u4EA4", "\u56E2\u961F\u5C06\u5931\u53BB\u6B63\u6587\u4E0E\u5386\u53F2\u7248\u672C\u7684\u8BBF\u95EE\u6743\u9650\u3002\u5DF2\u7ECF\u590D\u5236\u7684\u5185\u5BB9\u4ECD\u7531\u6301\u6709\u4EBA\u4FDD\u7559\u3002")) return;
      if (record !== submission || current !== team) return;
      const result = await request("/api/teams/" + action, { id: submission.id, revision: submission.revision, text: comment, ...decision ? { status: decision } : {} });
      await loadTeam(team.id);
      await loadRecord(result.id);
      status(action === "withdraw" ? "\u5DF2\u64A4\u56DE\uFF1B\u79C1\u4EBA\u539F\u4EF6\u672A\u6539\u53D8\u3002" : "\u5DF2\u4FDD\u5B58\u5230\u63D0\u4EA4 v" + result.version + " \u7684\u56E2\u961F\u52A8\u6001\u3002");
    }
    const commentForm = element5("team-comment-form");
    function reviewAction(action, decision) {
      if (commentForm.reportValidity()) run(() => recordAction(action, decision), void 0, commentForm);
    }
    commentForm.onsubmit = (event) => run.submit(event, () => recordAction("comment"));
    element5("team-review-changes").onclick = () => reviewAction("review", "changes_requested");
    element5("team-review-approve").onclick = () => reviewAction("review", "approved");
    element5("team-withdraw").onclick = () => reviewAction("withdraw");
    element5("team-record-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadRecord(record.id));
    };
    element5("team-version").onchange = async (event) => {
      const select = event.currentTarget, version = Number(select.value);
      select.value = String(displayedVersion);
      if (await mayReplace(select)) run(() => loadRecord(record.id, version));
    };
    const exportButton = button("\u5BFC\u51FA\u6B64\u63D0\u4EA4 JSON", () => run(async () => {
      const archive = await request("/api/teams/archive", { id: record.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-team-submission-" + record.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u6B64\u63D0\u4EA4\u7684\u6587\u5B57\u7248\u672C\u4E0E\u52A8\u6001\uFF1B\u4E0D\u662F\u5168\u56E2\u961F\u5907\u4EFD\u3002");
    }));
    exportButton.id = "team-record-export";
    element5("team-record-refresh").after(exportButton);
    page.addEventListener("input", (event) => {
      if (event.target.closest("form") && event.target.id !== "team-note-query") dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    return { open, leave };
  }

  // web/samples.mjs
  var element6 = (id) => document.getElementById(id);
  var roleNames2 = { owner: "\u8D1F\u8D23\u4EBA / \u79C1\u6709\u6240\u6709\u8005", editor: "\u7F16\u8F91\u8005", reviewer: "\u8BC4\u9605\u8005\uFF08\u6837\u672C\u53EA\u8BFB\uFF09", viewer: "\u53EA\u8BFB\u6210\u5458" };
  var actionNames = { create: "\u767B\u8BB0", edit: "\u8D44\u6599\u4FEE\u8BA2", consume: "\u9886\u7528", add: "\u8865\u5165", correct: "\u76D8\u70B9\u6821\u6B63", move: "\u79FB\u5E93", aliquot: "\u5206\u88C5\u8F6C\u51FA", retire: "\u8017\u5C3D\u5F52\u6863", restore: "\u6062\u590D" };
  function node3(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option2(value, label) {
    const result = node3("option", label);
    result.value = value;
    return result;
  }
  function button2(label, action) {
    const result = node3("button", label, "button secondary");
    result.type = "button";
    result.onclick = action;
    return result;
  }
  function metadataFields(prefix) {
    return `<label>\u6837\u672C\u540D\u79F0<input id="${prefix}-name" maxlength="120" required></label><label>\u7C7B\u522B<select id="${prefix}-kind"></select></label><label>\u6765\u6E90\uFF08\u52FF\u586B\u5199\u8EAB\u4EFD\u4FE1\u606F\uFF09<input id="${prefix}-origin" maxlength="200"></label><label>\u6279\u6B21<input id="${prefix}-batch" maxlength="100"></label><label>\u91C7\u96C6\u65E5\u671F<input id="${prefix}-collected_on" type="date"></label><label>\u5907\u6CE8<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;
  }
  function locationFields(prefix) {
    return `<label>\u51BB\u5B58\u76D2<select id="${prefix}-box"></select></label><label>\u5B54\u4F4D\uFF08\u5982 A1\uFF0C\u65E0\u76D2\u65F6\u7559\u7A7A\uFF09<input id="${prefix}-slot" maxlength="3" pattern="[A-P]([1-9]|1[0-9]|2[0-4])" placeholder="A1"></label>`;
  }
  function mountSamples() {
    const page = node3("section");
    page.id = "samples-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "samples-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="samples-title">\u6837\u672C\u4E0E\u51BB\u5B58</h1><p>\u4ECE\u6837\u672C\u7F16\u53F7\u5230\u5206\u88C5\u4E0E\u9886\u7528\uFF0C\u6BCF\u6B21\u53D8\u5316\u6709\u636E\u53EF\u67E5\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div>
    <p class="cloud-warning">\u9ED8\u8BA4\u4EC5\u81EA\u5DF1\u53EF\u89C1\u3002\u56E2\u961F\u7A7A\u95F4\u65B0\u5EFA\u7684\u6837\u672C\u548C\u76D2\u4F4D\u5BF9\u6574\u4E2A\u56E2\u961F\u53EF\u89C1\uFF0C\u767B\u8BB0\u524D\u987B\u660E\u786E\u786E\u8BA4\uFF1B\u79C1\u4EBA\u7B14\u8BB0\u4E0D\u4F1A\u4E00\u8D77\u5171\u4EAB\u3002\u8FD9\u91CC\u53EA\u662F\u4EBA\u5DE5\u53F0\u8D26\uFF0C\u672A\u8FDE\u63A5\u51B0\u7BB1\u6216\u4EEA\u5668\uFF0C\u4E0D\u8BB0\u5F55\u771F\u5B9E\u6E29\u5EA6\u3001\u81EA\u52A8\u76D8\u70B9\u6216\u6709\u6548\u7535\u5B50\u7B7E\u540D\u3002\u4E0D\u8981\u5F55\u5165\u53D7\u8BD5\u8005\u8EAB\u4EFD\u8D44\u6599\u3002</p>
    <p id="samples-status" class="cloud-status" role="status" aria-live="polite"></p><label>\u6837\u672C\u7A7A\u95F4<select id="sample-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u6837\u672C</option></select></label><p id="sample-scope-label"></p><p id="sample-context" hidden></p>
    <div class="cloud-actions"><button id="sample-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6837\u672C</button><button id="sample-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u6837\u672C</button><button id="sample-box-new" type="button" class="button secondary" data-optic="create">\u65B0\u589E\u51BB\u5B58\u76D2</button></div>
    <form id="sample-box-form" hidden><h2>\u65B0\u589E\u51BB\u5B58\u76D2</h2><p>\u8DEF\u5F84\u4E3A\u201C\u51B0\u7BB1/\u5E93\u4F4D \u2192 \u67B6/\u5C42 \u2192 \u76D2\u201D\uFF0C\u521B\u5EFA\u540E\u8DEF\u5F84\u4E0E\u5C3A\u5BF8\u56FA\u5B9A\uFF0C\u907F\u514D\u65E7\u5B54\u4F4D\u88AB\u91CD\u65B0\u89E3\u91CA\u3002</p><div class="sample-fields"><label>\u51B0\u7BB1 / \u5E93\u4F4D<input id="sample-box-freezer" maxlength="100" required></label><label>\u67B6 / \u5C42<input id="sample-box-rack" maxlength="60" required></label><label>\u76D2\u540D\u79F0<input id="sample-box-name" maxlength="100" required></label><label>\u58F0\u660E\u4FDD\u5B58\u6761\u4EF6\uFF08\u975E\u5B9E\u6D4B\uFF09<input id="sample-box-condition" maxlength="60" placeholder="\u5982 -80 \xB0C"></label><label>\u884C\u6570\uFF08A\u2013P\uFF09<input id="sample-box-rows" type="number" min="1" max="16" value="9" required></label><label>\u5217\u6570\uFF081\u201324\uFF09<input id="sample-box-columns" type="number" min="1" max="24" value="9" required></label></div><label id="sample-box-consent-label" class="cloud-consent"><input id="sample-box-consent" type="checkbox"> \u6211\u6709\u6743\u5C06\u8FD9\u4E2A\u4F4D\u7F6E\u767B\u8BB0\u5230\u5F53\u524D\u56E2\u961F\uFF0C\u6240\u6709\u56E2\u961F\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u51BB\u5B58\u76D2</button><button id="sample-box-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <form id="sample-create-form" hidden><h2>\u767B\u8BB0\u65B0\u6837\u672C</h2><div class="sample-fields"><label>\u7F16\u53F7\uFF08\u7A7A\u95F4\u5185\u552F\u4E00\uFF0C\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF09<input id="sample-create-code" maxlength="60" required></label>${metadataFields("sample-create")}<label>\u6570\u91CF\u5355\u4F4D\uFF08\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF09<select id="sample-create-unit"></select></label><label>\u521D\u59CB\u4F59\u91CF\uFF08\u6700\u591A 6 \u4F4D\u5C0F\u6570\uFF09<input id="sample-create-quantity" type="text" inputmode="decimal" maxlength="16" value="0" required></label>${locationFields("sample-create")}</div><label id="sample-create-consent-label" class="cloud-consent"><input id="sample-create-consent" type="checkbox"> \u6211\u6709\u6743\u5C06\u4EE5\u4E0A\u6837\u672C\u8D44\u6599\u767B\u8BB0\u5230\u5F53\u524D\u56E2\u961F\uFF0C\u6240\u6709\u56E2\u961F\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u6837\u672C</button><button id="sample-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <section class="freezer-workspace" aria-labelledby="sample-map-heading"><div class="freezer-heading"><h2 id="sample-map-heading">\u51BB\u5B58\u76D2\u4F4D\u56FE</h2><label>\u51BB\u5B58\u76D2<select id="sample-map-box"><option value="">\u8BF7\u9009\u62E9\u76D2</option></select></label></div><p id="sample-map-description" class="cloud-status" role="status"></p><div class="sample-map-scroll" tabindex="0" aria-label="\u51BB\u5B58\u76D2\u4F4D\u56FE\uFF0C\u53EF\u6A2A\u5411\u6EDA\u52A8" hidden><div id="sample-map" class="sample-map"></div></div></section>
    <form id="sample-filter-form" class="sample-filters"><label>\u641C\u7D22\u7F16\u53F7 / \u540D\u79F0 / \u6279\u6B21 / \u5907\u6CE8<input id="sample-query" maxlength="200" type="search"></label><label>\u72B6\u6001<select id="sample-status-filter"><option value="active">\u4F7F\u7528\u4E2D</option><option value="archived">\u5DF2\u5F52\u6863</option><option value="all">\u5168\u90E8</option></select></label><button class="button secondary">\u7B5B\u9009</button></form><p id="sample-count"></p><div id="sample-list" class="template-catalog"></div>
    <section id="sample-detail" hidden><div class="dialog-header"><h2 id="sample-detail-title"></h2><div class="cloud-actions"><button id="sample-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u6837\u672C</button><button id="sample-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u6837\u672C JSON</button></div></div><p id="sample-detail-summary"></p><dl id="sample-metadata" class="analysis-snapshot-meta"></dl><div id="sample-lineage"></div>
    <form id="sample-action-form"><h3>\u8BB0\u5F55\u4E00\u6B21\u53D8\u5316</h3><label>\u64CD\u4F5C<select id="sample-action"><option value="consume">\u9886\u7528 / \u6D88\u8017</option><option value="add">\u8865\u5165\u540C\u4E00\u6837\u672C</option><option value="correct">\u76D8\u70B9\u6821\u6B63\u4E3A\u6307\u5B9A\u4F59\u91CF</option><option value="move">\u79FB\u52A8 / \u79FB\u51FA\u51BB\u5B58\u76D2</option><option value="edit">\u4FEE\u8BA2\u540D\u79F0\u7B49\u8D44\u6599</option><option value="retire">\u8017\u5C3D\u540E\u5F52\u6863\uFF08\u91CA\u653E\u5B54\u4F4D\uFF09</option><option value="restore">\u6062\u590D\u5DF2\u5F52\u6863\u6837\u672C</option></select></label><label id="sample-action-quantity-label">\u672C\u6B21\u6570\u91CF<input id="sample-action-quantity" type="text" inputmode="decimal" maxlength="16"></label><div id="sample-action-location" class="sample-fields">${locationFields("sample-action")}</div><div id="sample-action-metadata" class="sample-fields">${metadataFields("sample-edit")}</div><label>\u539F\u56E0 / \u7528\u9014\uFF08\u5FC5\u586B\uFF09<textarea id="sample-action-reason" rows="3" maxlength="2000" required></textarea></label><button class="button primary">\u4FDD\u5B58\u6D41\u6C34</button></form>
    <details id="sample-aliquot-section"><summary>\u5206\u88C5\u4E3A\u65B0\u6837\u672C</summary><form id="sample-aliquot-form"><p>\u4ECE\u5F53\u524D\u4F59\u91CF\u6263\u9664\uFF0C\u518D\u5EFA\u7ACB\u540C\u5355\u4F4D\u7684\u5B50\u6837\u672C\u3002\u5931\u8D25\u65F6\u4E24\u8005\u4E00\u8D77\u56DE\u6EDA\uFF1B\u4E0D\u81EA\u52A8\u6362\u7B97\u5355\u4F4D\u3002\u6BCD\u7BA1\u5373\u4F7F\u4F59\u91CF\u4E3A\u96F6\u4E5F\u4E0D\u4F1A\u81EA\u52A8\u91CA\u653E\u5B54\u4F4D\u3002</p><div class="sample-fields"><label>\u5B50\u6837\u672C\u7F16\u53F7<input id="sample-aliquot-code" maxlength="60" required></label><label>\u5B50\u6837\u672C\u540D\u79F0<input id="sample-aliquot-name" maxlength="120" required></label><label>\u8F6C\u5165\u5B50\u6837\u672C\u7684\u6570\u91CF<input id="sample-aliquot-quantity" type="text" inputmode="decimal" maxlength="16" required></label>${locationFields("sample-aliquot")}</div><label>\u5206\u88C5\u539F\u56E0<textarea id="sample-aliquot-reason" maxlength="2000" rows="2" required></textarea></label><button class="button primary">\u786E\u8BA4\u5206\u88C5</button></form></details>
    <section><h3>\u4EC5\u6211\u53EF\u89C1\u7684\u5B9E\u9A8C\u5173\u8054</h3><p>\u53EA\u5173\u8054\u81EA\u5DF1\u6709\u6743\u6253\u5F00\u7684\u79C1\u4EBA\u5B9E\u9A8C\uFF0C\u4E0D\u5411\u56E2\u961F\u516C\u5F00\u5B9E\u9A8C\u6807\u9898\u3001\u7F16\u53F7\u3001\u539F\u6587\u6216\u9644\u4EF6\u3002\u5173\u8054\u4E0D\u4FEE\u6539\u5B9E\u9A8C\u5B8C\u6210\u9501\u5B9A\u6216\u6837\u672C\u4F59\u91CF\u3002</p><div id="sample-note-links"></div><form id="sample-link-form"><label>\u641C\u7D22\u81EA\u5DF1\u7684\u5DF2\u4FDD\u5B58\u5B9E\u9A8C<input id="sample-note-query" maxlength="200" type="search"></label><button id="sample-find-notes" type="button" class="button secondary" data-optic="find">\u641C\u7D22\u5B9E\u9A8C</button><label>\u9009\u62E9\u5B9E\u9A8C\uFF08\u6700\u591A\u524D 40 \u6761\uFF09<select id="sample-note-select" required></select></label><button class="button secondary">\u5173\u8054\u5230\u6B64\u6837\u672C</button></form></section>
    <h3>\u4E0D\u53EF\u8986\u76D6\u7684\u64CD\u4F5C\u6D41\u6C34</h3><div id="sample-events"></div></section>`;
    document.querySelector("main").append(page);
    const navigation = button2("\u6837\u672C\u4E0E\u51BB\u5B58", () => window.ColorLensNotebook.openPage("samples").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-samples";
    navigation.dataset.view = "samples";
    element6("nav-archive").before(navigation);
    const mobile = button2("\u6837\u672C\u4E0E\u51BB\u5B58", navigation.onclick);
    mobile.dataset.view = "samples";
    document.querySelector(".mobile-nav").append(mobile);
    let workspace = "private", settings2 = null, listing = null, current = null, context = null, dirty = false, noteSerial = 0;
    let mapSerial = 0;
    const status = (value) => {
      element6("samples-status").textContent = value;
    };
    const teamInput = () => ({ team_id: workspace === "private" ? null : workspace });
    const canWrite = () => listing && ["owner", "editor"].includes(listing.role);
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u6837\u672C\u4E0E\u51BB\u5B58\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    function readMetadata(prefix) {
      return Object.fromEntries(["name", "kind", "origin", "batch", "collected_on", "notes"].map((key2) => [key2, element6(prefix + "-" + key2).value]));
    }
    function readLocation(prefix) {
      return { box_id: element6(prefix + "-box").value || null, slot: element6(prefix + "-slot").value.trim().toUpperCase() };
    }
    function fillLocations() {
      for (const prefix of ["sample-create", "sample-action", "sample-aliquot"]) {
        const select = element6(prefix + "-box"), value = select.value;
        select.replaceChildren(option2("", "\u4E0D\u653E\u5165\u51BB\u5B58\u76D2"));
        for (const box of listing.boxes) select.append(option2(box.id, `${box.freezer} / ${box.rack} / ${box.name}`));
        if ([...select.options].some((item) => item.value === value)) select.value = value;
      }
    }
    function markCurrentSample() {
      for (const control of page.querySelectorAll("[data-current-sample]")) {
        if (control.dataset.currentSample === current?.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function resetDetails() {
      current = null;
      dirty = false;
      for (const id of ["sample-detail", "sample-create-form", "sample-box-form"]) element6(id).hidden = true;
      element6("sample-events").replaceChildren();
      element6("sample-note-links").replaceChildren();
      markCurrentSample();
    }
    async function refreshList(signal) {
      const target = element6("sample-list"), count = element6("sample-count");
      const query2 = element6("sample-query").value.trim(), filter = element6("sample-status-filter").value;
      count.setAttribute("role", "status");
      count.textContent = "\u6B63\u5728\u8BFB\u53D6\u6837\u672C\u2026";
      target.querySelector(":scope > .empty-result")?.remove();
      const finishLoading = startListLoad(target);
      try {
        const result = await request("/api/samples/list", { ...teamInput(), q: query2, status: filter }, { signal });
        signal?.throwIfAborted();
        listing = result;
      } catch (error) {
        if (!signal?.aborted) count.textContent = "\u6837\u672C\u5217\u8868\u672A\u80FD\u8F7D\u5165\u3002";
        throw error;
      } finally {
        finishLoading();
      }
      element6("sample-scope-label").textContent = listing.workspace + " \xB7 " + roleNames2[listing.role] + (workspace === "private" ? " \xB7 \u53EA\u6709\u81EA\u5DF1\u53EF\u89C1" : " \xB7 \u6B64\u7A7A\u95F4\u7684\u6837\u672C/\u76D2\u4F4D\u5BF9\u6574\u4E2A\u56E2\u961F\u53EF\u89C1");
      element6("sample-new").hidden = element6("sample-box-new").hidden = !canWrite();
      target.replaceChildren();
      for (const sample of listing.samples) {
        const article = node3("article", void 0, "template-card");
        article.dataset.sampleId = sample.id;
        const open2 = button2("\u67E5\u770B / \u8BB0\u5F55\u53D8\u5316", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadSample(sample.id), element6("sample-detail-title"));
        });
        open2.dataset.currentSample = sample.id;
        article.append(node3("h3", sample.code + " \xB7 " + sample.name), node3("p", `${sample.kind} \xB7 ${sample.quantity} ${sample.unit} \xB7 ${sample.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"}${sample.box_id ? " \xB7 " + sample.slot : " \xB7 \u672A\u6307\u5B9A\u76D2\u4F4D"}`), open2);
        target.append(article);
      }
      count.textContent = "\u5F53\u524D\u7B5B\u9009 " + listing.samples.length + " \u4E2A\u6837\u672C\uFF1B\u4E0D\u540C\u5355\u4F4D\u4E0D\u76F8\u52A0\u3002";
      if (!listing.samples.length) {
        const empty = node3("div", void 0, "empty-result");
        const filtered = Boolean(query2) || filter !== "all";
        empty.append(node3("p", filtered ? "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u6837\u672C\u3002" : "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u6837\u672C\u3002"));
        if (filtered) empty.append(button2("\u67E5\u770B\u5168\u90E8\u6837\u672C", () => run(async () => {
          element6("sample-query").value = "";
          element6("sample-status-filter").value = "all";
          await refreshList();
        }, element6("sample-query"))));
        target.append(empty);
      }
      markCurrentSample();
      fillLocations();
      const select = element6("sample-map-box"), selected = select.value;
      select.replaceChildren(option2("", "\u8BF7\u9009\u62E9\u76D2"));
      for (const box of listing.boxes) select.append(option2(box.id, `${box.freezer} / ${box.rack} / ${box.name} \xB7 ${box.rows}\xD7${box.columns}`));
      if (listing.boxes.some((box) => box.id === selected)) select.value = selected;
      else if (listing.boxes.length === 1) select.value = listing.boxes[0].id;
      await renderMap(signal);
    }
    async function renderMap(signal) {
      const ticket = ++mapSerial, target = element6("sample-map"), description = element6("sample-map-description");
      const id = element6("sample-map-box").value;
      target.parentElement.hidden = true;
      target.replaceChildren();
      target.removeAttribute("aria-busy");
      if (!id) {
        description.textContent = listing.boxes.length ? "\u9009\u62E9\u51BB\u5B58\u76D2\u67E5\u770B\u5B54\u4F4D\u3002" : canWrite() ? "\u65B0\u589E\u51BB\u5B58\u76D2\u540E\uFF0C\u53EF\u5728\u4F4D\u56FE\u4E2D\u76F4\u63A5\u9009\u62E9\u7A7A\u4F4D\u767B\u8BB0\u6837\u672C\u3002" : "\u6B64\u7A7A\u95F4\u6682\u65E0\u51BB\u5B58\u76D2\u3002";
        return;
      }
      description.textContent = "\u6B63\u5728\u8BFB\u53D6\u51BB\u5B58\u76D2\u4F4D\u2026";
      target.setAttribute("aria-busy", "true");
      let data;
      try {
        data = await request("/api/samples/box", { id }, { signal });
        signal?.throwIfAborted();
      } catch (error) {
        if (ticket === mapSerial && !signal?.aborted) description.textContent = "\u8BFB\u53D6\u76D2\u4F4D\u5931\u8D25\u3002" + error.message;
        return;
      } finally {
        if (ticket === mapSerial) target.removeAttribute("aria-busy");
      }
      if (ticket !== mapSerial || element6("sample-map-box").value !== id) return;
      const { box, occupants } = data, bySlot = new Map(occupants.map((sample) => [sample.slot, sample]));
      const free = box.rows * box.columns - occupants.length, writable = canWrite(), cells = [];
      target.style.gridTemplateColumns = `repeat(${box.columns},minmax(76px,1fr))`;
      description.textContent = `${occupants.length} \u4E2A\u5DF2\u5360\u7528\uFF0C${free} \u4E2A\u7A7A\u4F4D\u3002\u767B\u8BB0\u7684\u4FDD\u5B58\u6761\u4EF6\u4E3A${box.storage_condition || "\u672A\u586B\u5199"}\u3002` + (free && writable ? "\u9009\u62E9\u7A7A\u4F4D\u53EF\u76F4\u63A5\u767B\u8BB0\u3002" : "");
      for (let row = 0; row < box.rows; row++) {
        for (let column = 1; column <= box.columns; column++) {
          const slot = String.fromCharCode(65 + row) + column, sample = bySlot.get(slot);
          const cell = button2("", async (event) => {
            if (!await mayReplace(event.currentTarget)) return;
            if (sample) run(() => loadSample(sample.id), element6("sample-detail-title"));
            else beginCreate(box.id, slot);
          });
          cell.className = "sample-cell" + (sample ? " occupied" : "");
          cell.dataset.slot = slot;
          if (sample) cell.dataset.currentSample = sample.id;
          cell.disabled = !sample && !writable;
          cell.setAttribute("aria-label", slot + "\uFF0C" + (sample ? sample.code + "\uFF0C" + sample.quantity + " " + sample.unit : writable ? "\u7A7A\u4F4D\uFF0C\u767B\u8BB0\u6837\u672C" : "\u7A7A\u4F4D"));
          cell.append(node3("strong", slot), node3("span", sample?.code ?? "\u7A7A\u4F4D"));
          if (sample) cell.append(node3("small", sample.quantity + " " + sample.unit));
          cells.push(cell);
        }
      }
      target.replaceChildren(...cells);
      target.parentElement.hidden = false;
      markCurrentSample();
    }
    element6("sample-map").addEventListener("keydown", (event) => {
      const start = event.target.closest("button[data-slot]");
      const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
      if (!start || !direction || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const box = listing?.boxes.find((item) => item.id === element6("sample-map-box").value);
      if (!box) return;
      const [rowStep, columnStep] = direction;
      let row = start.dataset.slot.charCodeAt(0) - 65 + rowStep;
      let column = Number(start.dataset.slot.slice(1)) + columnStep;
      while (row >= 0 && row < box.rows && column >= 1 && column <= box.columns) {
        const next = element6("sample-map").querySelector(`[data-slot="${String.fromCharCode(65 + row)}${column}"]:enabled`);
        if (next) {
          next.focus();
          return;
        }
        row += rowStep;
        column += columnStep;
      }
    });
    async function open(id, signal) {
      if (id) resetDetails();
      const result = await request("/api/samples", void 0, { signal });
      signal?.throwIfAborted();
      settings2 = result;
      const select = element6("sample-workspace");
      select.replaceChildren();
      for (const item of settings2.workspaces) select.append(option2(item.team_id ?? "private", item.name));
      for (const prefix of ["sample-create", "sample-edit"]) {
        const target = element6(prefix + "-kind"), value = target.value;
        target.replaceChildren(...settings2.kinds.map((kind) => option2(kind, kind)));
        if (settings2.kinds.includes(value)) target.value = value;
      }
      const units = element6("sample-create-unit"), unit = units.value;
      units.replaceChildren(...settings2.units.map((value) => option2(value, value)));
      units.value = settings2.units.includes(unit) ? unit : "\xB5L";
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        resetDetails();
      }
      if (id) {
        const sample = await request("/api/samples/detail", { id }, { signal });
        signal?.throwIfAborted();
        workspace = sample.team_id ?? "private";
        select.value = workspace;
        await refreshList(signal);
        signal?.throwIfAborted();
        await showSample(sample, signal);
        return;
      }
      select.value = workspace;
      if (!dirty) {
        const previous = current?.id;
        await refreshList(signal);
        signal?.throwIfAborted();
        if (previous) await loadSample(previous, signal);
      }
      signal?.throwIfAborted();
      status(dirty ? "\u5C1A\u6709\u672A\u63D0\u4EA4\u7684\u8F93\u5165\uFF0C\u8BF7\u4FDD\u5B58\u6216\u4E3B\u52A8\u53D6\u6D88\u3002" : "\u6837\u672C\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\u539F\u4EF6\u6216\u5BFC\u51FA\u6587\u4EF6\u3002");
    }
    function beginCreate(boxId = null, slot = "") {
      dirty = false;
      element6("sample-create-form").reset();
      element6("sample-create-unit").value = "\xB5L";
      fillLocations();
      element6("sample-create-box").value = boxId ?? "";
      element6("sample-create-slot").value = slot;
      element6("sample-create-form").hidden = false;
      element6("sample-box-form").hidden = true;
      element6("sample-create-consent-label").hidden = workspace === "private";
      element6("sample-create-consent").required = workspace !== "private";
      element6("sample-create-form").scrollIntoView({ block: "start" });
      element6("sample-create-code").focus({ preventScroll: true });
    }
    async function loadSample(id, signal) {
      const value = await request("/api/samples/detail", { id }, { signal });
      signal?.throwIfAborted();
      await showSample(value, signal);
    }
    function actionVisibility() {
      const action = element6("sample-action").value;
      for (const [id, visible] of [["sample-action-quantity-label", ["consume", "add", "correct"].includes(action)], ["sample-action-location", action === "move"], ["sample-action-metadata", action === "edit"]]) {
        element6(id).hidden = !visible;
        for (const input of element6(id).querySelectorAll("input,select,textarea")) input.disabled = !visible;
      }
      element6("sample-action-quantity").required = ["consume", "add", "correct"].includes(action);
      element6("sample-action-quantity-label").firstChild.textContent = (action === "correct" ? "\u6821\u6B63\u540E\u7684\u603B\u4F59\u91CF" : "\u672C\u6B21\u53D8\u5316\u91CF") + "\uFF08" + (current?.unit ?? "") + "\uFF09";
    }
    async function showSample(value, signal) {
      current = value;
      dirty = false;
      element6("sample-create-form").hidden = element6("sample-box-form").hidden = true;
      element6("sample-detail").hidden = false;
      element6("sample-detail-title").textContent = value.code + " \xB7 " + value.name;
      element6("sample-detail-summary").textContent = `${value.workspace} \xB7 ${value.quantity} ${value.unit} \xB7 ${value.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"} \xB7 \u4FEE\u8BA2 ${value.revision} \xB7 \u7F16\u53F7\u4E0E\u5355\u4F4D\u56FA\u5B9A`;
      element6("sample-detail-title").tabIndex = -1;
      markCurrentSample();
      const target = element6("sample-metadata");
      target.replaceChildren();
      for (const [label, text2] of [["\u7C7B\u522B", value.kind], ["\u6765\u6E90", value.origin], ["\u6279\u6B21", value.batch], ["\u91C7\u96C6\u65E5\u671F", value.collected_on], ["\u5907\u6CE8", value.notes], ["\u4F4D\u7F6E", value.box ? `${value.box.freezer} / ${value.box.rack} / ${value.box.name} / ${value.slot}` : "\u672A\u6307\u5B9A\u76D2\u4F4D"]]) {
        target.append(node3("dt", label), node3("dd", text2 || "\u672A\u586B\u5199"));
      }
      const lineage = element6("sample-lineage");
      lineage.replaceChildren(node3("h3", "\u5206\u88C5\u8C31\u7CFB"));
      if (value.parent) lineage.append(button2("\u6BCD\u6837\u672C\uFF1A" + value.parent.code, async (event) => {
        if (await mayReplace(event.currentTarget)) run(() => loadSample(value.parent.id));
      }));
      for (const child of value.children) lineage.append(button2("\u5B50\u6837\u672C\uFF1A" + child.code + " \xB7 " + child.quantity + " " + child.unit, async (event) => {
        if (await mayReplace(event.currentTarget)) run(() => loadSample(child.id));
      }));
      if (!value.parent && !value.children.length) lineage.append(node3("p", "\u5C1A\u65E0\u5206\u88C5\u5173\u7CFB\u3002"));
      const write = ["owner", "editor"].includes(value.role);
      element6("sample-action-form").hidden = !write;
      element6("sample-aliquot-section").hidden = !write || value.status !== "active";
      element6("sample-aliquot-section").open = false;
      element6("sample-action-form").reset();
      element6("sample-aliquot-form").reset();
      for (const key2 of ["name", "kind", "origin", "batch", "collected_on", "notes"]) element6("sample-edit-" + key2).value = value[key2];
      fillLocations();
      element6("sample-action-box").value = value.box_id ?? "";
      element6("sample-action-slot").value = value.slot ?? "";
      const action = element6("sample-action");
      for (const item of action.options) item.disabled = value.status === "archived" ? item.value !== "restore" : item.value === "restore";
      action.value = value.status === "archived" ? "restore" : "consume";
      actionVisibility();
      const links = element6("sample-note-links");
      links.replaceChildren();
      for (const note of value.linked_notes) {
        const paragraph = node3("p"), link = node3("a", note.title + (note.deleted ? "\uFF08\u56DE\u6536\u7AD9\uFF09" : ""));
        link.href = "#entry/" + note.id;
        paragraph.append(link, button2("\u89E3\u9664\u6211\u7684\u5173\u8054", () => run(async () => {
          await request("/api/samples/link", { id: current.id, entry_id: note.id, active: false });
          await loadSample(current.id);
          refreshNotePanel();
        })));
        links.append(paragraph);
      }
      if (!value.linked_notes.length) links.append(node3("p", "\u5F53\u524D\u8D26\u53F7\u5C1A\u672A\u5173\u8054\u81EA\u5DF1\u7684\u5B9E\u9A8C\uFF1B\u770B\u4E0D\u5230\u5176\u4ED6\u4EBA\u7684\u5B9E\u9A8C\u5173\u8054\u3002"));
      const events = element6("sample-events");
      events.replaceChildren();
      for (const event of value.events) {
        const article = node3("article", void 0, "team-event");
        article.append(node3("strong", `\u4FEE\u8BA2 ${event.revision} \xB7 ${actionNames[event.kind]} \xB7 ${event.delta} ${value.unit} \u2192 ${event.balance} ${value.unit}`), node3("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8) + " \xB7 " + event.created_at), node3("pre", event.reason));
        const details = node3("details"), summary = node3("summary", "\u67E5\u770B\u5F53\u65F6\u7684\u8D44\u6599\u4E0E\u4F4D\u7F6E");
        details.append(summary, node3("pre", JSON.stringify(event.data, null, 2)));
        article.append(details);
        events.append(article);
      }
      await findNotes(signal);
      signal?.throwIfAborted();
      element6("sample-detail").scrollIntoView({ block: "start" });
      status("\u6837\u672C\u4E0E\u6D41\u6C34\u5DF2\u8BFB\u53D6\uFF1B\u81EA\u5DF1\u7684\u5B9E\u9A8C\u5173\u8054\u4E0D\u4F1A\u5411\u56E2\u961F\u516C\u5F00\u3002");
    }
    async function findNotes(signal) {
      const result = await request("/api/notebook?" + new URLSearchParams({ q: element6("sample-note-query").value, offset: "0" }), void 0, { signal });
      signal?.throwIfAborted();
      const select = element6("sample-note-select");
      select.replaceChildren(option2("", "\u8BF7\u9009\u62E9\u81EA\u5DF1\u7684\u5B9E\u9A8C"));
      for (const entry of result.entries) select.append(option2(entry.id, entry.data.title));
      if (context) {
        if (![...select.options].some((item) => item.value === context.id)) select.append(option2(context.id, context.title));
        select.value = context.id;
      }
    }
    async function afterMutation(sample) {
      dirty = false;
      await refreshList();
      await showSample(sample);
      refreshNotePanel();
    }
    element6("sample-workspace").onchange = async (event) => {
      const select = event.currentTarget, selected = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        workspace = selected;
        select.value = workspace;
        resetDetails();
        element6("sample-map-box").value = "";
        element6("sample-query").value = "";
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u4E0D\u4F1A\u8F6C\u79FB\u6216\u5171\u4EAB\u539F\u7A7A\u95F4\u6837\u672C\u3002");
      });
    };
    element6("sample-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    element6("sample-new").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) beginCreate();
    };
    element6("sample-box-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      dirty = false;
      element6("sample-box-form").reset();
      element6("sample-box-form").hidden = false;
      element6("sample-create-form").hidden = true;
      element6("sample-box-consent-label").hidden = workspace === "private";
      element6("sample-box-consent").required = workspace !== "private";
    };
    for (const prefix of ["sample-box", "sample-create"]) element6(prefix + "-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element6(prefix + "-form").hidden = true;
        dirty = false;
      }
    };
    element6("sample-map-box").onchange = () => run(renderMap);
    element6("sample-filter-form").onsubmit = (event) => {
      event.preventDefault();
      run(refreshList);
    };
    element6("sample-box-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/samples/box-create", { ...teamInput(), freezer: element6("sample-box-freezer").value, rack: element6("sample-box-rack").value, name: element6("sample-box-name").value, storage_condition: element6("sample-box-condition").value, rows: Number(element6("sample-box-rows").value), columns: Number(element6("sample-box-columns").value), consent: element6("sample-box-consent").checked });
      dirty = false;
      element6("sample-box-form").hidden = true;
      await refreshList();
      element6("sample-map-box").value = result.id;
      await renderMap();
      status("\u51BB\u5B58\u76D2\u5DF2\u767B\u8BB0\uFF1B\u4FDD\u5B58\u6761\u4EF6\u662F\u4EBA\u5DE5\u58F0\u660E\uFF0C\u4E0D\u662F\u5B9E\u6D4B\u6E29\u5EA6\u3002");
    });
    element6("sample-create-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/samples/create", { ...teamInput(), code: element6("sample-create-code").value, ...readMetadata("sample-create"), unit: element6("sample-create-unit").value, quantity: element6("sample-create-quantity").value, ...readLocation("sample-create"), consent: element6("sample-create-consent").checked });
      await afterMutation(result);
      status("\u6837\u672C\u5DF2\u767B\u8BB0\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u548C\u539F\u4EF6\u6CA1\u6709\u88AB\u516C\u5F00\u3002");
    });
    element6("sample-action").onchange = actionVisibility;
    element6("sample-action-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/samples/action", { id: current.id, revision: current.revision, action: element6("sample-action").value, quantity: element6("sample-action-quantity").value, ...readMetadata("sample-edit"), ...readLocation("sample-action"), reason: element6("sample-action-reason").value });
      await afterMutation(result);
      status("\u6D41\u6C34\u5DF2\u4FDD\u5B58\uFF0C\u539F\u6D41\u6C34\u6CA1\u6709\u88AB\u8986\u76D6\u3002");
    });
    element6("sample-aliquot-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/samples/aliquot", { id: current.id, revision: current.revision, code: element6("sample-aliquot-code").value, name: element6("sample-aliquot-name").value, quantity: element6("sample-aliquot-quantity").value, ...readLocation("sample-aliquot"), reason: element6("sample-aliquot-reason").value });
      await afterMutation(result);
      status("\u5DF2\u539F\u5B50\u5206\u88C5\uFF1A\u6BCD\u6837\u672C\u6263\u91CF\u4E0E\u5B50\u6837\u672C\u767B\u8BB0\u540C\u65F6\u5B8C\u6210\u3002");
    });
    element6("sample-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadSample(current.id));
    };
    element6("sample-export").onclick = () => run(async () => {
      const archive = await request("/api/samples/archive", { id: current.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-sample-" + current.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u6B64\u6837\u672C JSON\uFF1B\u4E0D\u662F\u6574\u4E2A\u7A7A\u95F4\u5907\u4EFD\u3002");
    });
    element6("sample-find-notes").onclick = () => run(findNotes);
    element6("sample-link-form").onsubmit = (event) => run.submit(event, async () => {
      const result = await request("/api/samples/link", { id: current.id, entry_id: element6("sample-note-select").value, active: true });
      await showSample(result);
      refreshNotePanel();
      status("\u5DF2\u5EFA\u7ACB\u4EC5\u81EA\u5DF1\u53EF\u89C1\u7684\u5B9E\u9A8C\u5173\u8054\uFF1B\u672A\u6539\u53D8\u5B9E\u9A8C\u5185\u5BB9\u6216\u6837\u672C\u4F59\u91CF\u3002");
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form") && !event.target.closest("#sample-filter-form") && event.target.id !== "sample-note-query") dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    const notePanel = node3("section");
    notePanel.id = "note-sample-links";
    element6("note-template-binding").after(notePanel);
    async function renderNote(entry) {
      const serial = ++noteSerial;
      notePanel.replaceChildren(node3("h3", "\u5173\u8054\u6837\u672C\uFF08\u4E0D\u4F1A\u5206\u4EAB\u6B64\u5B9E\u9A8C\uFF09"));
      try {
        const result = await request("/api/samples/for-note", { entry_id: entry.id });
        if (serial !== noteSerial) return;
        for (const sample of result.samples) notePanel.append(button2(sample.code + " \xB7 " + sample.name, () => window.ColorLensNotebook.openPage("samples", sample.id).catch((error) => toast(error.message, true))));
        if (!result.samples.length) notePanel.append(node3("p", "\u5C1A\u672A\u5173\u8054\u6837\u672C\u3002"));
      } catch (error) {
        if (serial === noteSerial) notePanel.append(node3("p", error.message));
      }
    }
    function refreshNotePanel() {
      const entry = window.ColorLensNotebook.getEntry();
      if (entry) renderNote(entry);
    }
    const shortcut = button2("\u5173\u8054\u6837\u672C", () => run(async () => {
      await window.ColorLensNotebook.flush();
      const entry = window.ColorLensNotebook.getEntry();
      context = { id: entry.id, title: entry.data.title };
      element6("sample-context").hidden = false;
      element6("sample-context").textContent = "\u6B63\u5728\u5173\u8054\u81EA\u5DF1\u7684\u5B9E\u9A8C\uFF1A" + context.title + "\u3002\u9009\u62E9\u6837\u672C\u540E\uFF0C\u5728\u201C\u4EC5\u6211\u53EF\u89C1\u7684\u5B9E\u9A8C\u5173\u8054\u201D\u786E\u8BA4\u3002";
      await window.ColorLensNotebook.openPage("samples");
    }));
    shortcut.id = "note-link-sample";
    document.getElementById("note-tool-list").append(shortcut);
    return { open, mayReplace, renderNote };
  }

  // web/inventory.mjs
  var element7 = (id) => document.getElementById(id);
  var statusNames2 = { pending: "\u5F85\u5BA1\u6279", approved: "\u5DF2\u6279\u51C6\uFF0C\u5F85\u5230\u8D27", partial: "\u5206\u6279\u5230\u8D27\u4E2D", received: "\u5DF2\u5168\u90E8\u5230\u8D27", rejected: "\u5DF2\u9A73\u56DE", cancelled: "\u5DF2\u53D6\u6D88", closed: "\u5DF2\u5173\u95ED\u5269\u4F59\u91CF" };
  var actionNames2 = { create: "\u9996\u6B21\u767B\u8BB0/\u7533\u8BF7", consume: "\u9886\u7528", add: "\u8865\u5165", correct: "\u76D8\u70B9\u6821\u6B63", edit: "\u8D44\u6599\u4FEE\u8BA2", dispose: "\u62A5\u5E9F", retire: "\u8017\u5C3D\u5F52\u6863", restore: "\u6062\u590D", receive: "\u5230\u8D27\u5165\u5E93", approve: "\u5BA1\u6279\u901A\u8FC7", reject: "\u9A73\u56DE", cancel: "\u53D6\u6D88", close: "\u5173\u95ED\u672A\u5230\u8D27\u4F59\u91CF", comment: "\u8FFD\u52A0\u8BF4\u660E" };
  var expiryNames = { expired: "\u5DF2\u8FC7\u767B\u8BB0\u6709\u6548\u671F\uFF0C\u7981\u6B62\u6B63\u5E38\u9886\u7528", today: "\u4ECA\u5929\u5230\u671F", soon: "30 \u5929\u5185\u5230\u671F", unknown: "\u6709\u6548\u671F\u672A\u767B\u8BB0", valid: "\u6709\u6548\u671F\u672A\u4E34\u8FD1" };
  var roleNames3 = { owner: "\u8D1F\u8D23\u4EBA / \u79C1\u6709\u6240\u6709\u8005", editor: "\u7F16\u8F91\u8005", reviewer: "\u8BC4\u9605\u8005\uFF08\u5E93\u5B58\u4E0E\u91C7\u8D2D\u53EA\u8BFB\uFF09", viewer: "\u53EA\u8BFB\u6210\u5458" };
  var summaryLabels = { active: "\u4F7F\u7528\u4E2D", low: "\u4F4E\u5E93\u5B58", soon: "30 \u5929\u5185\u5230\u671F", expired: "\u5DF2\u8FC7\u671F", unknown: "\u6709\u6548\u671F\u672A\u767B\u8BB0", archived: "\u5DF2\u5F52\u6863" };
  var purchaseStates = { pending: "\u5F85\u5BA1\u6279", approved: "\u5F85\u5230\u8D27", partial: "\u5206\u6279\u5230\u8D27", closed: "\u5DF2\u7ED3\u675F" };
  var closedStates = /* @__PURE__ */ new Set(["received", "rejected", "cancelled", "closed"]);
  var dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" });
  function node4(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option3(value, label) {
    const result = node4("option", label);
    result.value = value;
    return result;
  }
  function button3(label, operation) {
    const result = node4("button", label, "button secondary");
    result.type = "button";
    result.onclick = operation;
    return result;
  }
  function metadataFields2(prefix, identity2 = false) {
    return `<label>\u54C1\u540D<input id="${prefix}-name" maxlength="120" required></label>${identity2 ? `<label>\u5382\u5BB6<input id="${prefix}-manufacturer" maxlength="200"></label><label>\u8D27\u53F7<input id="${prefix}-catalogue" maxlength="100"></label><label>\u6279\u6B21\uFF08\u672A\u77E5\u65F6\u8BF7\u660E\u786E\u586B\u5199\u5F85\u6838\u5BF9\uFF09<input id="${prefix}-lot" maxlength="100" required></label>` : ""}<label>\u767B\u8BB0\u6709\u6548\u671F\uFF08\u622A\u6B62\u5F53\u65E5\u4ECD\u53EF\u7528\uFF0C\u6B21\u65E5\u8FC7\u671F\uFF09<input id="${prefix}-expires_on" type="date"></label><label>\u5F00\u5C01\u65E5\u671F<input id="${prefix}-opened_on" type="date"></label><label>\u4F4E\u5E93\u5B58\u9608\u503C<input id="${prefix}-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>\u5B58\u653E\u4F4D\u7F6E / \u6761\u4EF6\uFF08\u4EBA\u5DE5\u767B\u8BB0\uFF09<input id="${prefix}-storage" maxlength="200"></label><label>\u5907\u6CE8<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;
  }
  function mountInventory() {
    const page = node4("section");
    page.id = "inventory-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "inventory-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="inventory-title">\u5E93\u5B58\u4E0E\u91C7\u8D2D</h1><p>\u6309\u6279\u6B21\u7559\u5E93\u5B58\uFF0C\u6309\u5BA1\u6279\u548C\u5230\u8D27\u7559\u51ED\u636E\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="cloud-warning">\u9ED8\u8BA4\u79C1\u6709\uFF1B\u56E2\u961F\u7A7A\u95F4\u7684\u6279\u6B21\u3001\u91C7\u8D2D\u7406\u7531\u3001\u4F9B\u5E94\u5546\u4E0E\u9884\u8BA1\u603B\u989D\u5BF9\u6240\u6709\u56E2\u961F\u6210\u5458\u53EF\u89C1\uFF0C\u65B0\u767B\u8BB0\u987B\u786E\u8BA4\u3002\u8FD9\u91CC\u53EA\u662F\u4EBA\u5DE5\u53F0\u8D26\uFF0C\u4E0D\u81EA\u52A8\u4E0B\u5355\u3001\u4ED8\u6B3E\u3001\u53D1\u90AE\u4EF6\u6216\u5224\u5B9A\u8BD5\u5242\u5408\u683C\u3002\u6570\u91CF\u4E0D\u81EA\u52A8\u6362\u5355\u4F4D\uFF0C\u5386\u53F2\u4E0D\u80FD\u901A\u8FC7\u666E\u901A\u7F16\u8F91\u8986\u76D6\u3002</p><p id="inventory-status" class="cloud-status" role="status" aria-live="polite"></p>
    <label>\u5E93\u5B58\u7A7A\u95F4<select id="inventory-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u5E93\u5B58</option></select></label><p id="inventory-role"></p><div class="cloud-actions"><button id="inventory-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u53F0\u8D26</button><button id="inventory-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u8BD5\u5242\u6279\u6B21</button><button id="purchase-new" type="button" class="button secondary" hidden data-optic="create">\u7533\u8BF7\u91C7\u8D2D</button></div><p id="purchase-rule">\u91C7\u8D2D\u4EC5\u5728\u56E2\u961F\u4E2D\uFF0C\u7531\u7F16\u8F91\u8005\u63D0\u4EA4\u3001\u8D1F\u8D23\u4EBA\u72EC\u7ACB\u5BA1\u6279\uFF1B\u4E0D\u652F\u6301\u8D1F\u8D23\u4EBA\u81EA\u6279\u6216\u4EE3\u7533\u8BF7\u3002</p>
    <form id="inventory-create-form" hidden><h2>\u767B\u8BB0\u65B0\u6279\u6B21</h2><p>\u7F16\u53F7\u3001\u5382\u5BB6\u3001\u8D27\u53F7\u3001\u6279\u6B21\u548C\u5355\u4F4D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF1B\u4E0D\u540C\u6279\u6B21\u8BF7\u65B0\u5EFA\uFF0C\u4E0D\u7528\u201C\u8865\u5165\u201D\u6DF7\u6279\u3002</p><div class="sample-fields"><label>\u6279\u6B21\u53F0\u8D26\u7F16\u53F7<input id="inventory-create-code" maxlength="60" required></label>${metadataFields2("inventory-create", true)}<label>\u5355\u4F4D<select id="inventory-create-unit"></select></label><label>\u521D\u59CB\u4F59\u91CF<input id="inventory-create-quantity" inputmode="decimal" maxlength="16" value="0" required></label></div><label id="inventory-consent-label" class="cloud-consent"><input id="inventory-consent" type="checkbox"> \u6211\u6709\u6743\u5411\u5F53\u524D\u56E2\u961F\u767B\u8BB0\u4EE5\u4E0A\u6279\u6B21\u8D44\u6599\uFF0C\u6240\u6709\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u6279\u6B21</button><button id="inventory-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <form id="purchase-create-form" hidden><h2>\u63D0\u4EA4\u5355\u54C1\u91C7\u8D2D\u7533\u8BF7</h2><p>\u6279\u51C6\u6570\u91CF\u3001\u5355\u4F4D\u4E0E\u9884\u8BA1\u603B\u989D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF1B\u586B\u5199\u9519\u8BEF\u53EF\u53D6\u6D88\u540E\u91CD\u65B0\u7533\u8BF7\uFF0C\u4E0D\u8986\u76D6\u5386\u53F2\u3002\u603B\u989D\u4E3A\u4EBA\u6C11\u5E01\u4F30\u8BA1\u503C\uFF0C\u4E0D\u662F\u5355\u4EF7\u6216\u5B9E\u9645\u4ED8\u6B3E\u3002</p><div class="sample-fields"><label>\u54C1\u540D<input id="purchase-create-name" maxlength="120" required></label><label>\u5382\u5BB6<input id="purchase-create-manufacturer" maxlength="200"></label><label>\u8D27\u53F7<input id="purchase-create-catalogue" maxlength="100"></label><label>\u4F9B\u5E94\u5546\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="purchase-create-supplier" maxlength="200"></label><label>\u7533\u8BF7\u6570\u91CF<input id="purchase-create-quantity" inputmode="decimal" maxlength="16" required></label><label>\u5355\u4F4D<select id="purchase-create-unit"></select></label><label>\u9884\u8BA1\u603B\u989D CNY\uFF08\u672A\u4F30\u4EF7\u53EF\u586B 0\uFF09<input id="purchase-create-estimated" inputmode="decimal" maxlength="12" value="0.00" required></label><label>\u5907\u6CE8<textarea id="purchase-create-notes" maxlength="4000" rows="2"></textarea></label></div><label>\u7533\u8BF7\u539F\u56E0<textarea id="purchase-create-reason" maxlength="2000" rows="3" required></textarea></label><label class="cloud-consent"><input id="purchase-consent" type="checkbox" required> \u6211\u6709\u6743\u5C06\u4EE5\u4E0A\u91C7\u8D2D\u8D44\u6599\u4E0E\u9884\u8BA1\u603B\u989D\u63D0\u4EA4\u7ED9\u5F53\u524D\u56E2\u961F\u7684\u6240\u6709\u6210\u5458\u3002</label><div class="cloud-actions"><button class="button primary">\u63D0\u4EA4\u5F85\u5BA1\u6279\u7533\u8BF7</button><button id="purchase-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <h2>\u6279\u6B21\u4E0E\u63D0\u9192</h2><form id="inventory-filter-form" class="sample-filters"><label>\u641C\u7D22\u7F16\u53F7 / \u54C1\u540D / \u6279\u6B21 / \u8D27\u53F7<input id="inventory-query" type="search" maxlength="200"></label><label>\u72B6\u6001<select id="inventory-state"><option value="active">\u4F7F\u7528\u4E2D</option><option value="archived">\u5DF2\u5F52\u6863</option><option value="all">\u5168\u90E8</option></select></label><label>\u63D0\u9192<select id="inventory-alert-filter"><option value="all">\u5168\u90E8</option><option value="low">\u4F4E\u5E93\u5B58</option><option value="expired">\u5DF2\u8FC7\u671F</option><option value="soon">\u4ECA\u65E5 / 30 \u5929\u5185\u5230\u671F</option><option value="unknown">\u6709\u6548\u671F\u672A\u767B\u8BB0</option></select></label><button class="button secondary">\u7B5B\u9009</button></form><p id="inventory-count"></p><div id="inventory-list" class="template-catalog"></div>
    <section id="inventory-detail" hidden><div class="dialog-header"><h2 id="inventory-detail-title"></h2><div class="cloud-actions"><button id="inventory-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u6279\u6B21</button><button id="inventory-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u6279\u6B21 JSON</button></div></div><p id="inventory-detail-summary"></p><dl id="inventory-metadata" class="analysis-snapshot-meta"></dl>
    <form id="inventory-action-form"><h3>\u8BB0\u5F55\u5E93\u5B58\u53D8\u5316</h3><label>\u64CD\u4F5C<select id="inventory-action"><option value="consume">\u6B63\u5E38\u9886\u7528</option><option value="add">\u8865\u5165\u540C\u4E00\u6279\u6B21</option><option value="correct">\u76D8\u70B9\u6821\u6B63\u4E3A\u6307\u5B9A\u4F59\u91CF</option><option value="dispose">\u62A5\u5E9F / \u635F\u8017</option><option value="edit">\u4FEE\u8BA2\u540D\u79F0/\u9608\u503C/\u65E5\u671F/\u4F4D\u7F6E</option><option value="retire">\u8017\u5C3D\u540E\u5F52\u6863</option><option value="restore">\u6062\u590D\u5F52\u6863\u6279\u6B21</option></select></label><label id="inventory-action-quantity-label">\u672C\u6B21\u53D8\u5316\u91CF<input id="inventory-action-quantity" inputmode="decimal" maxlength="16"></label><div id="inventory-action-metadata" class="sample-fields">${metadataFields2("inventory-edit")}</div><label>\u64CD\u4F5C\u539F\u56E0<textarea id="inventory-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u4FDD\u5B58\u5E93\u5B58\u6D41\u6C34</button></form><h3>\u6765\u6E90\u5230\u8D27\u8BB0\u5F55</h3><div id="inventory-receipts"></div><h3>\u6279\u6B21\u64CD\u4F5C\u6D41\u6C34</h3><div id="inventory-events"></div></section>
    <h2>\u56E2\u961F\u91C7\u8D2D</h2><p>\u6B64\u5904\u4E0D\u53D7\u4E0A\u65B9\u5E93\u5B58\u7B5B\u9009\u5F71\u54CD\uFF1B\u63D0\u9192\u53EA\u5728\u9875\u9762\u663E\u793A\uFF0C\u4E0D\u53D1\u9001\u90AE\u4EF6\u6216\u901A\u77E5\u3002</p><div id="purchase-list" class="template-catalog"></div><section id="purchase-detail" hidden><div class="dialog-header"><h2 id="purchase-detail-title"></h2><div class="cloud-actions"><button id="purchase-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u7533\u8BF7</button><button id="purchase-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u7533\u8BF7 JSON</button></div></div><p id="purchase-detail-summary"></p><pre id="purchase-metadata"></pre><form id="purchase-action-form"><h3>\u5BA1\u6279 / \u5904\u7406</h3><label>\u64CD\u4F5C<select id="purchase-action"></select></label><label>\u8BF4\u660E<textarea id="purchase-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u4FDD\u5B58\u91C7\u8D2D\u5904\u7406</button></form>
    <form id="inventory-receive-form"><h3>\u4EBA\u5DE5\u786E\u8BA4\u5230\u8D27\u5E76\u5165\u5E93</h3><p class="cloud-warning">\u5230\u8D27\u7F16\u53F7\u5728\u672C\u7533\u8BF7\u5185\u552F\u4E00\u3002\u540C\u7F16\u53F7\u540C\u6570\u636E\u91CD\u8BD5\u4E0D\u4F1A\u91CD\u590D\u5165\u5E93\uFF0C\u6539\u52A8\u6570\u636E\u5219\u62D2\u7EDD\u3002\u7F51\u7EDC\u5F02\u5E38\u8BF7\u4FDD\u7559\u539F\u7F16\u53F7\u91CD\u8BD5\uFF0C\u4E0D\u8981\u91CD\u65B0\u7F16\u4E00\u4E2A\u7F16\u53F7\u3002\u5165\u5E93\u53EA\u8BB0\u5F55\u4EBA\u5DE5\u58F0\u660E\uFF0C\u4E0D\u7B49\u4E8E\u8D28\u91CF\u68C0\u9A8C\u6216\u771F\u5B9E\u4ED8\u6B3E\u3002</p><div class="sample-fields"><label>\u5230\u8D27\u7F16\u53F7\uFF08\u5982 DELIVERY-001\uFF09<input id="receive-reference" maxlength="60" required></label><label>\u672C\u6B21\u5230\u8D27\u6570\u91CF<input id="receive-quantity" inputmode="decimal" maxlength="16" required></label><label>\u5165\u5E93\u65B9\u5F0F<select id="receive-mode"><option value="new">\u5EFA\u7ACB\u65B0\u6279\u6B21\u53F0\u8D26</option><option value="existing">\u8865\u5165\u5DF2\u6709\u5339\u914D\u6279\u6B21</option></select></label></div><label id="receive-existing-label">\u76EE\u6807\u6279\u6B21\uFF08\u540C\u5355\u4F4D\u3001\u5382\u5BB6/\u8D27\u53F7\uFF1B\u65E0\u8D27\u53F7\u65F6\u8FD8\u9700\u540C\u540D\uFF09<select id="receive-lot"></select></label><div id="receive-new-fields" class="sample-fields"><label>\u65B0\u6279\u6B21\u53F0\u8D26\u7F16\u53F7<input id="receive-code" maxlength="60" required></label><label>\u5B9E\u9645\u5230\u8D27\u6279\u6B21<input id="receive-lot-number" maxlength="100" required></label><label>\u6709\u6548\u671F<input id="receive-expires" type="date"></label><label>\u4F4E\u5E93\u5B58\u9608\u503C<input id="receive-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>\u5B58\u653E\u4F4D\u7F6E / \u6761\u4EF6<input id="receive-storage" maxlength="200"></label><label>\u672C\u6279\u6B21\u5907\u6CE8<textarea id="receive-notes" maxlength="4000" rows="2"></textarea></label></div><label>\u5230\u8D27\u8BF4\u660E<textarea id="receive-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u786E\u8BA4\u5230\u8D27\u5E76\u5165\u5E93</button></form><h3>\u5206\u6279\u5230\u8D27</h3><div id="purchase-receipts"></div><h3>\u7533\u8BF7\u4E0E\u5BA1\u6279\u6D41\u6C34</h3><div id="purchase-events"></div></section>`;
    document.querySelector("main").append(page);
    const filterForm = element7("inventory-filter-form"), inventoryList = element7("inventory-list");
    const overview = node4("dl", void 0, "inventory-overview");
    overview.setAttribute("aria-label", "\u5F53\u524D\u7A7A\u95F4\u5E93\u5B58\u6982\u89C8");
    overview.hidden = true;
    const counters = Object.fromEntries(Object.entries(summaryLabels).map(([key2, label]) => {
      const card = node4("div"), value = node4("dd", "0");
      card.append(node4("dt", label), value);
      overview.append(card);
      return [key2, value];
    }));
    element7("purchase-rule").after(overview);
    const reminders = node4("details", void 0, "inventory-reminders");
    reminders.innerHTML = "<summary></summary><ul></ul>";
    reminders.hidden = true;
    overview.after(reminders);
    const purchaseList = element7("purchase-list"), purchaseFilters = node4("div", void 0, "inventory-purchase-filters");
    purchaseFilters.setAttribute("role", "group");
    purchaseFilters.setAttribute("aria-label", "\u6309\u91C7\u8D2D\u72B6\u6001\u7B5B\u9009");
    purchaseList.before(purchaseFilters);
    inventoryList.className = "inventory-batch-table";
    const navigation = button3("\u5E93\u5B58\u4E0E\u91C7\u8D2D", () => window.ColorLensNotebook.openPage("inventory").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-inventory";
    navigation.dataset.view = "inventory";
    element7("nav-archive").before(navigation);
    const mobile = button3("\u5E93\u5B58\u4E0E\u91C7\u8D2D", navigation.onclick);
    mobile.dataset.view = "inventory";
    document.querySelector(".mobile-nav").append(mobile);
    let workspace = "private", settings2 = null, listing = null, selected = null, targets = [], dirty = false;
    let previousWorkspace = null, purchaseFilter = "all";
    const status = (value) => {
      element7("inventory-status").textContent = value;
    };
    const teamInput = () => ({ team_id: workspace === "private" ? null : workspace });
    const canWrite = () => listing && ["owner", "editor"].includes(listing.role);
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u5E93\u5B58\u4E0E\u91C7\u8D2D\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    function markCurrentRecord() {
      for (const control of page.querySelectorAll("[data-inventory-record]")) {
        if (control.dataset.inventoryRecord === selected?.record.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function clearDetail() {
      selected = null;
      dirty = false;
      for (const id of ["inventory-detail", "purchase-detail", "inventory-create-form", "purchase-create-form"]) element7(id).hidden = true;
      markCurrentRecord();
    }
    function readMetadata(prefix, identity2 = false) {
      const keys = ["name", "expires_on", "opened_on", "minimum", "storage", "notes", ...identity2 ? ["manufacturer", "catalogue", "lot"] : []];
      return Object.fromEntries(keys.map((key2) => [key2, element7(prefix + "-" + key2).value]));
    }
    function renderEvents(target, events, unit = null) {
      const timeline = node4("ol", void 0, "inventory-timeline");
      for (const event of [...events].reverse()) {
        const item = node4("li"), title = `\u4FEE\u8BA2 ${event.revision} \xB7 ${actionNames2[event.kind]}`;
        const balance = unit ? ` \xB7 ${event.delta} ${unit} \u2192 ${event.balance} ${unit}` : "";
        const time = node4("time", dateTime.format(new Date(event.created_at)));
        time.dateTime = event.created_at;
        item.append(node4("strong", title + balance), time, node4("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8)), node4("p", event.reason, "inventory-event-reason"));
        const details = node4("details");
        details.append(node4("summary", "\u67E5\u770B\u5F53\u65F6\u7684\u53F0\u8D26\u5FEB\u7167"), node4("pre", JSON.stringify(event.data, null, 2)));
        item.append(details);
        timeline.append(item);
      }
      target.replaceChildren(timeline);
    }
    function renderOverview() {
      const sameWorkspace = previousWorkspace === workspace;
      for (const [key2, value] of Object.entries(counters)) {
        const prior = value.textContent, next = String(listing.summary[key2]);
        if (!sameWorkspace || document.documentElement.dataset.motion !== "full") {
          value.textContent = next;
          continue;
        }
        if (prior === next) continue;
        const outgoing = node4("span", void 0, "inventory-count-before");
        outgoing.dataset.count = prior;
        outgoing.setAttribute("aria-hidden", "true");
        const incoming = node4("span", next, "inventory-count-current");
        const finish = () => {
          if (incoming.parentElement === value) value.textContent = next;
        };
        incoming.addEventListener("animationend", finish, { once: true });
        incoming.addEventListener("animationcancel", finish, { once: true });
        value.dataset.direction = Number(next) > Number(prior) ? "up" : "down";
        value.replaceChildren(outgoing, incoming);
      }
      overview.hidden = false;
      previousWorkspace = workspace;
      const total = listing.summary.expired + listing.summary.soon;
      reminders.querySelector("summary").textContent = total ? `\u6709\u6548\u671F\u63D0\u9192 \xB7 ${total} \u4E2A\u6279\u6B21` : "\u6709\u6548\u671F\u63D0\u9192 \xB7 \u6682\u65E0";
      reminders.hidden = false;
      if (!sameWorkspace) reminders.open = total > 0;
      const list = reminders.querySelector("ul");
      list.replaceChildren();
      for (const reminder of listing.reminders) {
        const item = node4("li");
        item.append(
          button3(reminder.name + " \xB7 " + reminder.code, async (event) => {
            if (await mayReplace(event.currentTarget)) run(() => loadLot(reminder.id));
          }),
          node4("span", reminder.expires_on + " \xB7 " + (reminder.expiry === "expired" ? "\u5DF2\u8FC7\u671F" : expiryNames[reminder.expiry]))
        );
        list.append(item);
      }
      if (!total) list.append(node4("li", "\u4F7F\u7528\u4E2D\u7684\u6279\u6B21\u6CA1\u6709\u5DF2\u8FC7\u671F\u6216 30 \u5929\u5185\u5230\u671F\u7684\u8BB0\u5F55\u3002"));
      if (total > listing.reminders.length) list.append(node4("li", "\u4EC5\u5217\u51FA\u6700\u65E9\u7684 5 \u4E2A\u6279\u6B21\u3002\u53EF\u7528\u4E0B\u65B9\u7B5B\u9009\u67E5\u770B\u5176\u4F59\u8BB0\u5F55\u3002"));
    }
    function renderLots(previousRevisions) {
      element7("inventory-count").textContent = `\u5F53\u524D\u7B5B\u9009 ${listing.lots.length} \u4E2A\u6279\u6B21`;
      if (!listing.lots.length) {
        const empty = node4("div", void 0, "empty-result");
        const filtered = Boolean(element7("inventory-query").value.trim()) || element7("inventory-state").value !== "all" || element7("inventory-alert-filter").value !== "all";
        empty.append(node4("p", filtered ? "\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u6279\u6B21\u3002" : "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u5E93\u5B58\u6279\u6B21\u3002"));
        if (filtered) empty.append(button3("\u67E5\u770B\u5168\u90E8\u6279\u6B21", () => run(async () => {
          element7("inventory-query").value = "";
          element7("inventory-state").value = "all";
          element7("inventory-alert-filter").value = "all";
          await refreshList();
        }, element7("inventory-query"))));
        inventoryList.replaceChildren(empty);
        return;
      }
      const table3 = node4("table"), header = table3.createTHead(), head = header.insertRow(), body = table3.createTBody();
      table3.setAttribute("aria-label", "\u5E93\u5B58\u6279\u6B21");
      table3.setAttribute("role", "table");
      header.setAttribute("role", "rowgroup");
      head.setAttribute("role", "row");
      body.setAttribute("role", "rowgroup");
      const headings = ["\u54C1\u540D / \u7F16\u53F7", "\u6279\u6B21 / \u8D27\u53F7", "\u4F59\u91CF / \u9608\u503C", "\u767B\u8BB0\u6709\u6548\u671F", "\u72B6\u6001", "\u64CD\u4F5C"];
      for (const label of headings) {
        const heading = node4("th", label);
        heading.scope = "col";
        heading.setAttribute("role", "columnheader");
        head.append(heading);
      }
      for (const lot of listing.lots) {
        const row = body.insertRow();
        row.dataset.lotId = lot.id;
        row.setAttribute("role", "row");
        const priorRevision = previousRevisions.get(lot.id);
        row.toggleAttribute("data-revision-updated", priorRevision !== void 0 && priorRevision !== lot.revision);
        const name = node4("th");
        name.scope = "row";
        name.setAttribute("role", "rowheader");
        name.append(node4("strong", lot.name), node4("small", lot.code));
        row.append(name);
        const values = [
          [lot.lot, lot.catalogue],
          [lot.quantity + " " + lot.unit, "\u9608\u503C " + lot.minimum + " " + lot.unit],
          [lot.expires_on || "\u672A\u767B\u8BB0", lot.expires_on ? expiryNames[lot.alerts.expiry] : ""],
          [lot.status === "archived" ? "\u5DF2\u5F52\u6863" : "\u4F7F\u7528\u4E2D", lot.alerts.low_stock && lot.status === "active" ? "\u4F4E\u5E93\u5B58" : ""]
        ];
        for (const [value, detail] of values) {
          const cell = row.insertCell();
          cell.dataset.label = headings[cell.cellIndex];
          cell.setAttribute("role", "cell");
          cell.append(node4("span", value));
          if (detail) cell.append(node4("small", detail));
        }
        const action = row.insertCell();
        action.setAttribute("role", "cell");
        action.append(button3("\u67E5\u770B\u6279\u6B21", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadLot(lot.id), element7("inventory-detail-title"));
        }));
        action.firstChild.dataset.inventoryRecord = lot.id;
        action.firstChild.setAttribute("aria-label", "\u67E5\u770B\u6279\u6B21 " + lot.code);
        row.dataset.alert = lot.status === "active" ? lot.alerts.expiry : "";
      }
      inventoryList.replaceChildren(table3);
    }
    function renderPurchases() {
      const purchases = listing.purchases;
      const groupOf = (item) => closedStates.has(item.status) ? "closed" : item.status;
      purchaseFilters.hidden = workspace === "private";
      purchaseFilters.replaceChildren();
      for (const [key2, label] of Object.entries({ all: "\u5168\u90E8", ...purchaseStates })) {
        const count = key2 === "all" ? purchases.length : purchases.filter((item) => groupOf(item) === key2).length;
        const control = button3(`${label} ${count}`, () => {
          purchaseFilter = key2;
          renderPurchases();
          purchaseFilters.querySelector("[aria-pressed=true]").focus();
        });
        control.setAttribute("aria-pressed", String(purchaseFilter === key2));
        purchaseFilters.append(control);
      }
      purchaseList.replaceChildren();
      const visible = purchases.filter((item) => purchaseFilter === "all" || groupOf(item) === purchaseFilter);
      for (const item of visible) {
        const article = node4("article", void 0, "template-card inventory-purchase");
        article.dataset.purchaseId = item.id;
        article.dataset.status = item.status;
        const open2 = button3("\u67E5\u770B\u7533\u8BF7", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadPurchase(item.id), element7("purchase-detail-title"));
        });
        open2.dataset.inventoryRecord = item.id;
        article.append(
          node4("span", statusNames2[item.status], "inventory-purchase-status"),
          node4("h3", item.name),
          node4("p", `\u5DF2\u5230\u8D27 ${item.received} / ${item.quantity} ${item.unit} \xB7 \u9884\u8BA1\u603B\u989D \xA5${item.estimated_total}`),
          open2
        );
        purchaseList.append(article);
      }
      if (!visible.length) {
        const empty = node4("div", void 0, "empty-result");
        empty.append(node4("p", workspace === "private" ? "\u5207\u6362\u5230\u56E2\u961F\u7A7A\u95F4\u67E5\u770B\u91C7\u8D2D\u7533\u8BF7\u3002" : purchases.length ? "\u8BE5\u72B6\u6001\u6682\u65E0\u91C7\u8D2D\u7533\u8BF7\u3002" : "\u5F53\u524D\u56E2\u961F\u6682\u65E0\u91C7\u8D2D\u7533\u8BF7\u3002"));
        if (purchases.length) empty.append(button3("\u67E5\u770B\u5168\u90E8\u7533\u8BF7", () => {
          purchaseFilter = "all";
          renderPurchases();
          purchaseFilters.querySelector("[aria-pressed=true]").focus();
        }));
        purchaseList.append(empty);
      }
      markCurrentRecord();
    }
    async function refreshList(signal) {
      const previousRevisions = new Map(previousWorkspace === workspace ? listing?.lots.map((lot) => [lot.id, lot.revision]) : []);
      const count = element7("inventory-count");
      count.setAttribute("role", "status");
      count.textContent = "\u6B63\u5728\u8BFB\u53D6\u5E93\u5B58\u6279\u6B21\u2026";
      const finishLots = startListLoad(inventoryList), finishPurchases = startListLoad(purchaseList);
      try {
        const result = await request("/api/inventory/list", { ...teamInput(), q: element7("inventory-query").value, status: element7("inventory-state").value, alert: element7("inventory-alert-filter").value }, { signal });
        signal?.throwIfAborted();
        listing = result;
      } catch (error) {
        if (!signal?.aborted) count.textContent = "\u5E93\u5B58\u6279\u6B21\u672A\u80FD\u8F7D\u5165\u3002";
        throw error;
      } finally {
        finishLots();
        finishPurchases();
      }
      element7("inventory-role").textContent = listing.workspace + " \xB7 " + roleNames3[listing.role] + " \xB7 \u4E1A\u52A1\u65E5\u671F " + listing.business_date + "\uFF08Asia/Shanghai\uFF09";
      element7("inventory-new").hidden = !canWrite();
      element7("purchase-new").hidden = workspace === "private" || listing.role !== "editor";
      if (previousWorkspace !== workspace) purchaseFilter = "all";
      renderOverview();
      renderLots(previousRevisions);
      renderPurchases();
    }
    async function open(target, signal) {
      if (target) clearDetail();
      const result = await request("/api/inventory", void 0, { signal });
      signal?.throwIfAborted();
      settings2 = result;
      const select = element7("inventory-workspace");
      select.replaceChildren(...settings2.workspaces.map((item) => option3(item.team_id ?? "private", item.name)));
      for (const id of ["inventory-create-unit", "purchase-create-unit"]) {
        const input = element7(id), previous = input.value;
        input.replaceChildren(...settings2.units.map((unit) => option3(unit, unit)));
        input.value = settings2.units.includes(previous) ? previous : "mL";
      }
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        clearDetail();
      }
      if (target) {
        const [kind, id] = target.split("/");
        const record = await request(kind === "purchase" ? "/api/inventory/purchase" : "/api/inventory/detail", { id }, { signal });
        signal?.throwIfAborted();
        workspace = record.team_id ?? "private";
        select.value = workspace;
        await refreshList(signal);
        signal?.throwIfAborted();
        if (kind === "purchase") await showPurchase(record, signal);
        else showLot(record);
        return;
      }
      select.value = workspace;
      if (!dirty) {
        const previous = selected;
        await refreshList(signal);
        signal?.throwIfAborted();
        if (previous?.kind === "purchase") await loadPurchase(previous.record.id, signal);
        if (previous?.kind === "lot") await loadLot(previous.record.id, signal);
      }
      signal?.throwIfAborted();
      status(dirty ? "\u672A\u63D0\u4EA4\u8F93\u5165\u4ECD\u4FDD\u7559\uFF0C\u8BF7\u4FDD\u5B58\u6216\u4E3B\u52A8\u53D6\u6D88\u3002" : "\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u67E5\u770B\u4E0D\u81EA\u52A8\u4E0B\u8F7D\u6216\u4EA7\u751F\u5916\u90E8\u8BA2\u5355\u3002");
    }
    function inventoryActionVisibility() {
      const action = element7("inventory-action").value, numeric = ["consume", "add", "correct", "dispose"].includes(action);
      element7("inventory-action-quantity-label").hidden = !numeric;
      element7("inventory-action-quantity").disabled = !numeric;
      element7("inventory-action-quantity").required = numeric;
      element7("inventory-action-quantity-label").firstChild.textContent = (action === "correct" ? "\u6821\u6B63\u540E\u7684\u603B\u4F59\u91CF" : "\u672C\u6B21\u53D8\u5316\u91CF") + "\uFF08" + (selected?.record.unit ?? "") + "\uFF09";
      element7("inventory-action-metadata").hidden = action !== "edit";
      for (const input of element7("inventory-action-metadata").querySelectorAll("input,textarea")) input.disabled = action !== "edit";
    }
    function showLot(record) {
      selected = { kind: "lot", record };
      dirty = false;
      for (const id of ["purchase-detail", "inventory-create-form", "purchase-create-form"]) element7(id).hidden = true;
      element7("inventory-detail").hidden = false;
      element7("inventory-detail-title").textContent = record.code + " \xB7 " + record.name;
      element7("inventory-detail-summary").textContent = `${record.workspace} \xB7 ${record.quantity} ${record.unit} \xB7 ${record.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"} \xB7 \u4FEE\u8BA2 ${record.revision} \xB7 ${record.alerts.low_stock ? "\u4F4E\u5E93\u5B58 \xB7 " : ""}${expiryNames[record.alerts.expiry]}`;
      element7("inventory-detail-title").tabIndex = -1;
      markCurrentRecord();
      const metadata = element7("inventory-metadata");
      metadata.replaceChildren();
      for (const [label, value] of [["\u5382\u5BB6", record.manufacturer], ["\u8D27\u53F7", record.catalogue], ["\u6279\u6B21", record.lot], ["\u6709\u6548\u671F", record.expires_on], ["\u5F00\u5C01\u65E5\u671F", record.opened_on], ["\u4F4D\u7F6E / \u6761\u4EF6", record.storage], ["\u5907\u6CE8", record.notes]]) metadata.append(node4("dt", label), node4("dd", value || "\u672A\u586B\u5199"));
      element7("inventory-action-form").hidden = !["owner", "editor"].includes(record.role);
      element7("inventory-action-form").reset();
      for (const key2 of ["name", "expires_on", "opened_on", "minimum", "storage", "notes"]) element7("inventory-edit-" + key2).value = record[key2];
      const actions2 = element7("inventory-action");
      for (const item of actions2.options) item.disabled = record.status === "archived" ? item.value !== "restore" : item.value === "restore" || item.value === "consume" && record.alerts.expiry === "expired";
      actions2.value = record.status === "archived" ? "restore" : record.alerts.expiry === "expired" ? "dispose" : "consume";
      inventoryActionVisibility();
      renderEvents(element7("inventory-events"), record.events, record.unit);
      const receipts = element7("inventory-receipts");
      receipts.replaceChildren();
      for (const item of record.receipts) {
        const paragraph = node4("p", `${item.reference} \xB7 ${item.quantity} ${record.unit} \xB7 ${item.created_at} `);
        paragraph.append(button3("\u67E5\u770B\u91C7\u8D2D\u6765\u6E90", () => window.ColorLensNotebook.openPage("inventory", "purchase/" + item.purchase_id)));
        receipts.append(paragraph);
      }
      if (!record.receipts.length) receipts.append(node4("p", "\u6682\u65E0\u91C7\u8D2D\u6765\u6E90\uFF1B\u624B\u5DE5\u767B\u8BB0/\u8865\u5165\u4E0D\u7B49\u4E8E\u5DF2\u7ECF\u5BA1\u6279\u91C7\u8D2D\u3002"));
      element7("inventory-detail").scrollIntoView({ block: "start" });
      status("\u6279\u6B21\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u8EAB\u4EFD\u3001\u5355\u4F4D\u56FA\u5B9A\uFF0C\u4FEE\u8BA2\u53EA\u8FFD\u52A0\u6D41\u6C34\u3002");
    }
    async function loadLot(id, signal) {
      const record = await request("/api/inventory/detail", { id }, { signal });
      signal?.throwIfAborted();
      showLot(record);
    }
    function receiveVisibility() {
      const existing = element7("receive-mode").value === "existing";
      element7("receive-existing-label").hidden = !existing;
      element7("receive-lot").disabled = !existing;
      element7("receive-lot").required = existing;
      element7("receive-new-fields").hidden = existing;
      for (const input of element7("receive-new-fields").querySelectorAll("input,textarea")) input.disabled = existing;
    }
    async function showPurchase(record, signal) {
      selected = { kind: "purchase", record };
      dirty = false;
      for (const id of ["inventory-detail", "inventory-create-form", "purchase-create-form"]) element7(id).hidden = true;
      element7("purchase-detail").hidden = false;
      element7("purchase-detail-title").textContent = record.name + " \xB7 " + statusNames2[record.status];
      element7("purchase-detail-summary").textContent = `${record.workspace} \xB7 \u5DF2\u5230 ${record.received} / \u6279\u51C6 ${record.quantity} ${record.unit} \xB7 \u5269\u4F59 ${record.remaining} ${record.unit} \xB7 \u9884\u8BA1\u603B\u989D CNY ${record.estimated_total}\uFF08\u975E\u5B9E\u9645\u4ED8\u6B3E\uFF09 \xB7 \u4FEE\u8BA2 ${record.revision}`;
      element7("purchase-metadata").textContent = `\u5382\u5BB6\uFF1A${record.manufacturer || "\u672A\u586B\u5199"}
\u8D27\u53F7\uFF1A${record.catalogue || "\u672A\u586B\u5199"}
\u4F9B\u5E94\u5546\uFF1A${record.supplier || "\u672A\u586B\u5199"}
\u7533\u8BF7\u8005\u8D26\u53F7\uFF1A${record.creator}
\u7533\u8BF7\u539F\u56E0\uFF1A${record.justification}
\u5907\u6CE8\uFF1A${record.notes}`;
      element7("purchase-detail-title").tabIndex = -1;
      markCurrentRecord();
      const write = ["owner", "editor"].includes(record.role), owner = record.role === "owner", own = record.creator === settings2.user_id, allowed = write ? ["comment"] : [];
      if (owner && record.status === "pending" && !own) allowed.push("approve", "reject");
      if (write && (owner || own) && ["pending", "approved"].includes(record.status) && record.received === "0") allowed.push("cancel");
      if (owner && record.status === "partial") allowed.push("close");
      element7("purchase-action-form").hidden = !allowed.length;
      element7("purchase-action-form").reset();
      element7("purchase-action").replaceChildren(...allowed.map((action) => option3(action, actionNames2[action])));
      renderEvents(element7("purchase-events"), record.events);
      const receipts = element7("purchase-receipts");
      receipts.replaceChildren();
      for (const item of record.receipts) {
        const paragraph = node4("p", `${item.reference} \xB7 ${item.quantity} ${record.unit} \xB7 ${item.created_at} `);
        paragraph.append(button3("\u6279\u6B21 " + item.code, () => window.ColorLensNotebook.openPage("inventory", "lot/" + item.lot_id)));
        receipts.append(paragraph);
      }
      if (!record.receipts.length) receipts.append(node4("p", "\u5C1A\u672A\u8BB0\u5F55\u5230\u8D27\u3002"));
      const receive = write && ["approved", "partial"].includes(record.status);
      const receiveForm = element7("inventory-receive-form");
      receiveForm.hidden = true;
      receiveForm.reset();
      targets = [];
      if (receive) {
        const all = await request("/api/inventory/list", { team_id: record.team_id, status: "active" }, { signal });
        signal?.throwIfAborted();
        const normalize = (value) => value.trim().normalize("NFC").toUpperCase();
        targets = all.lots.filter((lot) => lot.unit === record.unit && normalize(lot.manufacturer) === normalize(record.manufacturer) && normalize(lot.catalogue) === normalize(record.catalogue) && (record.catalogue || normalize(lot.name) === normalize(record.name)));
      }
      element7("receive-lot").replaceChildren(option3("", "\u8BF7\u9009\u62E9\u5339\u914D\u6279\u6B21"), ...targets.map((lot) => option3(lot.id, lot.code + " \xB7 " + lot.lot + " \xB7 " + lot.quantity + " " + lot.unit)));
      receiveVisibility();
      receiveForm.hidden = !receive;
      element7("purchase-detail").scrollIntoView({ block: "start" });
      status("\u91C7\u8D2D\u7533\u8BF7\u5DF2\u8BFB\u53D6\uFF1B\u5BA1\u6279\u4E0D\u81EA\u52A8\u4E0B\u5355\u3001\u4ED8\u6B3E\u6216\u53D1\u90AE\u4EF6\u3002");
    }
    async function loadPurchase(id, signal) {
      const record = await request("/api/inventory/purchase", { id }, { signal });
      signal?.throwIfAborted();
      await showPurchase(record, signal);
    }
    async function afterMutation(kind, record) {
      dirty = false;
      await refreshList();
      if (kind === "purchase") await showPurchase(record);
      else showLot(record);
    }
    element7("inventory-workspace").onchange = async (event) => {
      const select = event.currentTarget, next = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        workspace = next;
        select.value = workspace;
        clearDetail();
        element7("inventory-query").value = "";
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u539F\u7A7A\u95F4\u5E93\u5B58\u4E0D\u4F1A\u8F6C\u79FB\u6216\u5171\u4EAB\u3002");
      });
    };
    element7("inventory-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    filterForm.onsubmit = (event) => {
      event.preventDefault();
      run(refreshList);
    };
    element7("inventory-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clearDetail();
      element7("inventory-create-form").reset();
      element7("inventory-create-unit").value = "mL";
      element7("inventory-create-form").hidden = false;
      element7("inventory-consent-label").hidden = workspace === "private";
      element7("inventory-consent").required = workspace !== "private";
      element7("inventory-create-form").scrollIntoView({ block: "start" });
    };
    element7("purchase-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clearDetail();
      element7("purchase-create-form").reset();
      element7("purchase-create-unit").value = "mL";
      element7("purchase-create-form").hidden = false;
    };
    for (const prefix of ["inventory", "purchase"]) element7(prefix + "-create-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element7(prefix + "-create-form").hidden = true;
        dirty = false;
      }
    };
    element7("inventory-create-form").onsubmit = (event) => run.submit(event, async () => {
      const record = await request("/api/inventory/create", { ...teamInput(), code: element7("inventory-create-code").value, ...readMetadata("inventory-create", true), unit: element7("inventory-create-unit").value, quantity: element7("inventory-create-quantity").value, consent: element7("inventory-consent").checked });
      await afterMutation("lot", record);
      status("\u6279\u6B21\u5DF2\u767B\u8BB0\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u548C\u5176\u4ED6\u7A7A\u95F4\u8D44\u6599\u6CA1\u6709\u516C\u5F00\u3002");
    });
    element7("inventory-action").onchange = inventoryActionVisibility;
    element7("inventory-action-form").onsubmit = (event) => run.submit(event, async () => {
      const record = await request("/api/inventory/action", { id: selected.record.id, revision: selected.record.revision, action: element7("inventory-action").value, quantity: element7("inventory-action-quantity").value, ...readMetadata("inventory-edit"), reason: element7("inventory-action-reason").value });
      await afterMutation("lot", record);
      status("\u5E93\u5B58\u53D8\u5316\u5DF2\u4FDD\u5B58\u4E3A\u65B0\u6D41\u6C34\u3002");
    });
    element7("purchase-create-form").onsubmit = (event) => run.submit(event, async () => {
      const record = await request("/api/inventory/purchase-create", { ...teamInput(), name: element7("purchase-create-name").value, manufacturer: element7("purchase-create-manufacturer").value, catalogue: element7("purchase-create-catalogue").value, supplier: element7("purchase-create-supplier").value, quantity: element7("purchase-create-quantity").value, unit: element7("purchase-create-unit").value, estimated_total: element7("purchase-create-estimated").value, reason: element7("purchase-create-reason").value, notes: element7("purchase-create-notes").value, consent: element7("purchase-consent").checked });
      await afterMutation("purchase", record);
      status("\u5DF2\u63D0\u4EA4\u5F85\u5BA1\u6279\u7533\u8BF7\uFF0C\u6CA1\u6709\u53D1\u8D77\u771F\u5B9E\u8BA2\u5355\u6216\u4ED8\u6B3E\u3002");
    });
    element7("purchase-action-form").onsubmit = (event) => run.submit(event, async () => {
      const action = element7("purchase-action").value;
      const purchase = selected.record, reason = element7("purchase-action-reason").value;
      if (["cancel", "close"].includes(action) && !await confirmWorkspaceAction(
        page,
        action === "close" ? "\u5173\u95ED\u672A\u5230\u8D27\u4F59\u91CF" : "\u53D6\u6D88\u91C7\u8D2D\u7533\u8BF7",
        "\u6B64\u64CD\u4F5C\u4EC5\u66F4\u65B0\u5E73\u53F0\u91C7\u8D2D\u53F0\u8D26\u3002\u5B9E\u9645\u4F9B\u5E94\u5546\u8BA2\u5355\u9700\u53E6\u884C\u5904\u7406\u3002"
      )) return;
      if (selected?.record !== purchase) return;
      const record = await request("/api/inventory/purchase-action", { id: purchase.id, revision: purchase.revision, action, reason });
      await afterMutation("purchase", record);
      status("\u91C7\u8D2D\u5904\u7406\u5DF2\u4FDD\u5B58\uFF0C\u5386\u53F2\u7533\u8BF7\u4E0E\u5230\u8D27\u8BB0\u5F55\u672A\u8986\u76D6\u3002");
    });
    element7("receive-mode").onchange = receiveVisibility;
    element7("inventory-receive-form").onsubmit = (event) => run.submit(event, async () => {
      const existing = element7("receive-mode").value === "existing", target = targets.find((lot) => lot.id === element7("receive-lot").value), result = await request("/api/inventory/receive", { id: selected.record.id, revision: selected.record.revision, reference: element7("receive-reference").value, quantity: element7("receive-quantity").value, reason: element7("receive-reason").value, ...existing ? { lot_id: element7("receive-lot").value, lot_revision: target?.revision } : { code: element7("receive-code").value, lot: element7("receive-lot-number").value, expires_on: element7("receive-expires").value, minimum: element7("receive-minimum").value, storage: element7("receive-storage").value, notes: element7("receive-notes").value } });
      await afterMutation("purchase", result.purchase);
      status(result.replayed ? "\u6B64\u5230\u8D27\u7F16\u53F7\u5DF2\u8BB0\u8D26\uFF0C\u672C\u6B21\u4EC5\u8FD4\u56DE\u73B0\u72B6\uFF0C\u6CA1\u6709\u91CD\u590D\u5165\u5E93\u3002" : "\u5230\u8D27\u6570\u91CF\u3001\u5E93\u5B58\u4E0E\u91C7\u8D2D\u72B6\u6001\u5DF2\u5728\u540C\u4E00\u4E8B\u52A1\u5185\u4FDD\u5B58\u3002");
    });
    element7("inventory-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadLot(selected.record.id));
    };
    element7("purchase-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadPurchase(selected.record.id));
    };
    for (const [id, kind, route] of [["inventory-export", "lot", "/api/inventory/archive"], ["purchase-export", "purchase", "/api/inventory/purchase-archive"]]) element7(id).onclick = () => run(async () => {
      const archive = await request(route, { id: selected.record.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-" + kind + "-" + selected.record.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u5355\u4EFD\u53F0\u8D26\uFF0C\u4E0D\u662F\u6574\u4E2A\u7A7A\u95F4\u5907\u4EFD\u6216\u8D22\u52A1\u51ED\u8BC1\u3002");
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form") && !event.target.closest("#inventory-filter-form")) dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    return { open, mayReplace };
  }

  // web/equipment.mjs
  var element8 = (id) => document.getElementById(id);
  var statuses = { available: "\u53EF\u9884\u7EA6", maintenance: "\u7EF4\u62A4\u4E2D", retired: "\u5DF2\u9000\u5F79", confirmed: "\u5DF2\u9884\u7EA6", cancelled: "\u5DF2\u53D6\u6D88", completed: "\u5DF2\u5B8C\u6210" };
  var actions = { create: "\u8BBE\u5907\u767B\u8BB0", edit: "\u8D44\u6599\u4FEE\u8BA2", maintenance: "\u8FDB\u5165\u7EF4\u62A4", available: "\u6062\u590D\u53EF\u9884\u7EA6", retire: "\u9000\u5F79", book: "\u9884\u7EA6", cancel: "\u53D6\u6D88", complete: "\u4EBA\u5DE5\u4F7F\u7528\u8BB0\u5F55" };
  function node5(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option4(value, label) {
    const result = node5("option", label);
    result.value = value;
    return result;
  }
  function button4(label, operation) {
    const result = node5("button", label, "button secondary");
    result.type = "button";
    result.onclick = operation;
    return result;
  }
  function fields(prefix) {
    return `<label>\u8BBE\u5907\u540D\u79F0<input id="${prefix}-name" maxlength="120" required></label><label>\u578B\u53F7<input id="${prefix}-model" maxlength="120"></label><label>\u5E8F\u5217\u53F7<input id="${prefix}-serial" maxlength="120"></label><label>\u4F4D\u7F6E<input id="${prefix}-location" maxlength="200"></label><label>\u8BF4\u660E<textarea id="${prefix}-notes" maxlength="2000" rows="3"></textarea></label>`;
  }
  var localInput = (value) => {
    const date2 = new Date(value);
    return new Date(date2.getTime() - date2.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  };
  var displayTime = (value) => new Date(value).toLocaleString("zh-CN");
  var displayDay = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", weekday: "short" });
  var displayClock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
  var dateKey = (value) => localInput(value).slice(0, 10);
  var moveDate = (date2, days) => new Date(date2.getFullYear(), date2.getMonth(), date2.getDate() + days);
  var utcInput = (id) => {
    const value = element8(id).value;
    if (!value || !Number.isFinite(new Date(value).getTime())) throw new Error("\u8BF7\u586B\u5199\u6709\u6548\u7684\u672C\u5730\u65F6\u95F4\u3002");
    return new Date(value).toISOString();
  };
  function mountEquipment() {
    const page = node5("section");
    page.id = "equipment-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "equipment-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="equipment-title">\u8BBE\u5907\u4E0E\u9884\u7EA6</h1><p>\u6309\u7A7A\u95F2\u65F6\u6BB5\u9884\u7EA6\uFF0C\u6309\u5B9E\u9645\u4F7F\u7528\u8865\u5145\u8BB0\u5F55\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="cloud-warning">\u9ED8\u8BA4\u79C1\u6709\u3002\u56E2\u961F\u8BBE\u5907\u7531\u8D1F\u8D23\u4EBA\u7EF4\u62A4\uFF0C\u8D1F\u8D23\u4EBA/\u7F16\u8F91\u8005\u53EF\u9884\u7EA6\uFF0C\u5176\u4ED6\u6210\u5458\u53EA\u8BFB\uFF1B\u56E2\u961F\u5185\u7684\u9884\u7EA6\u7528\u9014\u548C\u4EBA\u5DE5\u4F7F\u7528\u8BB0\u5F55\u5747\u53EF\u89C1\uFF0C\u52FF\u7C98\u8D34\u79C1\u4EBA\u5B9E\u9A8C\u539F\u6587\u3002\u65F6\u95F4\u6309\u6D4F\u89C8\u5668\u672C\u5730\u65F6\u533A\u8F93\u5165\uFF0C\u4FDD\u5B58\u4E3A UTC\uFF1B\u8FD9\u4E0D\u662F\u8BBE\u5907\u786C\u4EF6\u63A7\u5236\u3001\u4EEA\u5668\u65E5\u5FD7\u3001\u771F\u5B9E\u6E29\u5EA6\u3001\u8BA1\u8D39\u6216\u7535\u5B50\u7B7E\u7F72\u3002</p><p id="equipment-status" class="cloud-status" role="status" aria-live="polite"></p><label>\u8BBE\u5907\u7A7A\u95F4<select id="equipment-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u8BBE\u5907</option></select></label><p id="equipment-role"></p><div class="cloud-actions"><button id="equipment-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u8BBE\u5907</button><button id="equipment-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u8BBE\u5907</button></div>
    <form id="equipment-create-form" hidden><h2>\u767B\u8BB0\u8BBE\u5907</h2><div class="sample-fields"><label>\u552F\u4E00\u8BBE\u5907\u7F16\u53F7<input id="equipment-create-code" maxlength="60" required></label>${fields("equipment-create")}</div><label id="equipment-consent-label" class="cloud-consent"><input id="equipment-consent" type="checkbox"> \u6211\u6709\u6743\u5411\u5F53\u524D\u56E2\u961F\u767B\u8BB0\u6B64\u8BBE\u5907\uFF0C\u9884\u7EA6\u7528\u9014\u548C\u4F7F\u7528\u8BB0\u5F55\u5BF9\u6574\u4E2A\u56E2\u961F\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u8BBE\u5907</button><button id="equipment-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form><div id="equipment-list" class="template-catalog"></div>
    <section id="equipment-detail" hidden><div class="dialog-header"><h2 id="equipment-detail-title"></h2><div class="cloud-actions"><button id="equipment-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u8BBE\u5907</button><button id="equipment-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u8BBE\u5907 JSON</button></div></div><p id="equipment-detail-summary"></p><pre id="equipment-metadata"></pre>
    <form id="equipment-manage-form"><h3>\u8BBE\u5907\u7EF4\u62A4\u4E0E\u4FEE\u8BA2</h3><label>\u64CD\u4F5C<select id="equipment-action"><option value="edit">\u4FEE\u8BA2\u8BBE\u5907\u8D44\u6599</option><option value="maintenance">\u8FDB\u5165\u7EF4\u62A4</option><option value="available">\u6062\u590D\u53EF\u9884\u7EA6</option><option value="retire">\u9000\u5F79</option></select></label><div id="equipment-edit-fields" class="sample-fields">${fields("equipment-edit")}</div><label>\u539F\u56E0<textarea id="equipment-manage-reason" rows="2" maxlength="1000" required></textarea></label><p>\u7EF4\u62A4/\u9000\u5F79\u524D\u987B\u660E\u786E\u53D6\u6D88\u6240\u6709\u672A\u7ED3\u675F\u9884\u7EA6\uFF0C\u4E0D\u4F1A\u9759\u9ED8\u53D6\u6D88\u522B\u4EBA\u7684\u5B89\u6392\u3002</p><button class="button secondary">\u4FDD\u5B58\u8BBE\u5907\u53D8\u5316</button></form>
    <form id="equipment-book-form"><h3>\u9884\u7EA6\u4F7F\u7528</h3><p>\u6700\u77ED 1 \u5206\u949F\uFF0C\u6700\u957F 7 \u5929\uFF0C\u672A\u6765\u4E00\u5E74\u5185\uFF1B\u5141\u8BB8\u8865\u767B\u521A\u5F00\u59CB\u7684 15 \u5206\u949F\u3002\u76F8\u90BB\u65F6\u6BB5\u53EF\u9884\u7EA6\uFF0C\u91CD\u53E0\u65F6\u6BB5\u4F1A\u88AB\u6570\u636E\u5E93\u62D2\u7EDD\u3002\u4FEE\u6539\u65F6\u6BB5\u8BF7\u5148\u53D6\u6D88\u65E7\u9884\u7EA6\u518D\u65B0\u5EFA\u3002</p><div class="sample-fields"><label>\u5F00\u59CB\u65F6\u95F4\uFF08\u6D4F\u89C8\u5668\u672C\u5730\uFF09<input id="equipment-book-start" type="datetime-local" required></label><label>\u7ED3\u675F\u65F6\u95F4\uFF08\u6D4F\u89C8\u5668\u672C\u5730\uFF09<input id="equipment-book-end" type="datetime-local" required></label></div><label>\u9884\u7EA6\u7528\u9014\uFF08\u56E2\u961F\u5185\u53EF\u89C1\uFF09<textarea id="equipment-book-purpose" maxlength="500" rows="2" required></textarea></label><button class="button primary">\u786E\u8BA4\u9884\u7EA6</button></form>
    <section class="equipment-agenda" aria-labelledby="equipment-agenda-title"><div class="equipment-agenda-heading"><h3 id="equipment-agenda-title">\u4E03\u5929\u9884\u7EA6</h3><button id="equipment-jump-book" type="button" class="button primary" hidden>\u586B\u5199\u9884\u7EA6</button></div><div class="equipment-week-controls"><label>\u8D77\u59CB\u65E5\u671F<input id="equipment-week" type="date"></label><label>\u9884\u7EA6\u72B6\u6001<select id="equipment-booking-state"><option value="all">\u5168\u90E8</option><option value="confirmed">\u5DF2\u9884\u7EA6</option><option value="cancelled">\u5DF2\u53D6\u6D88</option><option value="completed">\u5DF2\u5B8C\u6210</option></select></label><div class="equipment-week-actions"><button id="equipment-week-prev" type="button" class="button secondary">\u524D\u4E03\u5929</button><button id="equipment-week-today" type="button" class="button secondary">\u4ECE\u4ECA\u5929\u8D77</button><button id="equipment-week-next" type="button" class="button secondary">\u540E\u4E03\u5929</button></div></div><p id="equipment-booking-count" class="cloud-status" role="status"></p><ol id="equipment-days" aria-label="\u4E03\u5929\u9884\u7EA6\u6570\u91CF"></ol><div id="equipment-bookings"></div></section>
    <form id="equipment-booking-action-form" hidden><h3 id="equipment-booking-action-title">\u5904\u7406\u9884\u7EA6</h3><label>\u64CD\u4F5C<select id="equipment-booking-action"><option value="cancel">\u53D6\u6D88\u9884\u7EA6</option><option value="complete">\u586B\u5199\u5B9E\u9645\u4F7F\u7528\u8BB0\u5F55</option></select></label><div id="equipment-actual-fields" class="sample-fields"><label>\u5B9E\u9645\u5F00\u59CB\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="equipment-actual-start" type="datetime-local" required></label><label>\u5B9E\u9645\u7ED3\u675F\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="equipment-actual-end" type="datetime-local" required></label></div><label>\u8BF4\u660E<textarea id="equipment-booking-reason" maxlength="1000" rows="2" required></textarea></label><button class="button primary">\u4FDD\u5B58\u9884\u7EA6\u5904\u7406</button></form><h3>\u64CD\u4F5C\u8BB0\u5F55</h3><p id="equipment-events-count"></p><div id="equipment-events"></div></section>`;
    document.querySelector("main").append(page);
    const navigation = button4("\u8BBE\u5907\u4E0E\u9884\u7EA6", () => window.ColorLensNotebook.openPage("equipment").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-equipment";
    navigation.dataset.view = "equipment";
    element8("nav-archive").before(navigation);
    const mobile = button4("\u8BBE\u5907\u4E0E\u9884\u7EA6", navigation.onclick);
    mobile.dataset.view = "equipment";
    document.querySelector(".mobile-nav").append(mobile);
    const agenda = page.querySelector(".equipment-agenda"), week = element8("equipment-week"), bookingState = element8("equipment-booking-state");
    element8("equipment-manage-form").before(agenda);
    let workspace = "private", settings2 = null, listing = null, current = null, booking = null, dirty = false;
    const status = (value) => {
      element8("equipment-status").textContent = value;
    };
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u8BBE\u5907\u4E0E\u9884\u7EA6\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const readFields = (prefix) => Object.fromEntries(["name", "model", "serial", "location", "notes"].map((key2) => [key2, element8(prefix + "-" + key2).value]));
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    function markCurrentDevice() {
      for (const card of element8("equipment-list").querySelectorAll("[data-device-id]")) {
        const control = card.querySelector("button");
        if (card.dataset.deviceId === current?.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function clear() {
      current = null;
      booking = null;
      dirty = false;
      element8("equipment-create-form").hidden = element8("equipment-detail").hidden = true;
      markCurrentDevice();
    }
    async function refreshList(signal) {
      const target = element8("equipment-list"), finishLoading = startListLoad(target);
      status("\u6B63\u5728\u8BFB\u53D6\u8BBE\u5907\u5217\u8868\u2026");
      try {
        const result = await request("/api/equipment/list", { team_id: workspace === "private" ? null : workspace }, { signal });
        signal?.throwIfAborted();
        listing = result;
      } catch (error) {
        if (!signal?.aborted) status("\u8BBE\u5907\u5217\u8868\u672A\u80FD\u8F7D\u5165\u3002");
        throw error;
      } finally {
        finishLoading();
      }
      element8("equipment-role").textContent = listing.workspace + " \xB7 " + (listing.role === "owner" ? "\u6240\u6709\u8005/\u8D1F\u8D23\u4EBA\uFF0C\u53EF\u7EF4\u62A4\u4E0E\u9884\u7EA6" : listing.role === "editor" ? "\u7F16\u8F91\u8005\uFF0C\u53EF\u9884\u7EA6" : "\u53EA\u8BFB\u6210\u5458\uFF0C\u4E0D\u53EF\u7EF4\u62A4\u6216\u9884\u7EA6");
      element8("equipment-new").hidden = listing.role !== "owner";
      target.replaceChildren();
      for (const device of listing.devices) {
        const card = node5("article", void 0, "template-card");
        card.dataset.deviceId = device.id;
        const view2 = button4("\u67E5\u770B / \u9884\u7EA6", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadDevice(device.id), element8("equipment-detail-title"));
        });
        card.append(node5("h3", device.code + " \xB7 " + device.name), node5("p", statuses[device.status] + " \xB7 " + (device.location || "\u672A\u767B\u8BB0\u4F4D\u7F6E")), view2);
        target.append(card);
      }
      if (!listing.devices.length) target.append(node5("p", "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u8BBE\u5907\uFF0C\u79C1\u4EBA\u8BBE\u5907\u4E0D\u4F1A\u81EA\u52A8\u51FA\u73B0\u5728\u56E2\u961F\u4E2D\u3002", "empty-result"));
      markCurrentDevice();
    }
    async function open(id, signal) {
      if (id) clear();
      const result = await request("/api/equipment", void 0, { signal });
      signal?.throwIfAborted();
      settings2 = result;
      const selector = element8("equipment-workspace");
      selector.replaceChildren(...settings2.workspaces.map((item) => option4(item.team_id ?? "private", item.name)));
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        clear();
      }
      if (id) {
        const device = await request("/api/equipment/detail", { id }, { signal });
        signal?.throwIfAborted();
        workspace = device.team_id ?? "private";
        selector.value = workspace;
        await refreshList(signal);
        signal?.throwIfAborted();
        showDevice(device);
        return;
      }
      selector.value = workspace;
      if (!dirty) {
        const previous = current?.id;
        await refreshList(signal);
        signal?.throwIfAborted();
        if (previous) await loadDevice(previous, signal);
      }
      signal?.throwIfAborted();
      status(dirty ? "\u672A\u63D0\u4EA4\u8F93\u5165\u4ECD\u4FDD\u7559\u3002" : "\u8BBE\u5907\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF0C\u4E0D\u8FDE\u63A5\u6216\u63A7\u5236\u4EEA\u5668\u3002");
    }
    function manageVisibility() {
      const visible = element8("equipment-action").value === "edit";
      element8("equipment-edit-fields").hidden = !visible;
      for (const input of element8("equipment-edit-fields").querySelectorAll("input,textarea")) input.disabled = !visible;
    }
    function actualVisibility() {
      const visible = element8("equipment-booking-action").value === "complete";
      element8("equipment-actual-fields").hidden = !visible;
      for (const input of element8("equipment-actual-fields").querySelectorAll("input")) input.disabled = !visible;
    }
    function renderBookings() {
      if (!current) return;
      const start = /* @__PURE__ */ new Date((week.value || dateKey(Date.now())) + "T00:00:00");
      if (!week.value) week.value = dateKey(start);
      const end = moveDate(start, 7), state2 = bookingState.value, target = element8("equipment-bookings");
      const visible = current.bookings.filter((item) => item.starts_at < end.getTime() && item.ends_at > start.getTime() && (state2 === "all" || item.status === state2)).sort((a, b) => a.starts_at - b.starts_at);
      target.replaceChildren();
      element8("equipment-booking-count").textContent = `${visible.length} \u6761\u9884\u7EA6\uFF0C\u65E5\u671F\u548C\u65F6\u95F4\u6309\u672C\u673A\u65F6\u533A\u663E\u793A\u3002`;
      const days = element8("equipment-days");
      days.replaceChildren();
      const groups = /* @__PURE__ */ new Map();
      for (let offset = 0; offset < 7; offset++) {
        const day = moveDate(start, offset), next = moveDate(start, offset + 1), key2 = dateKey(day), label = displayDay.format(day);
        const count = visible.filter((item2) => item2.starts_at < next.getTime() && item2.ends_at > day.getTime()).length;
        const item = node5("li");
        item.dataset.hasBooking = String(count > 0);
        item.append(node5("strong", label), node5("span", count + " \u6761"));
        days.append(item);
        groups.set(key2, { label, bookings: [] });
      }
      for (const item of visible) groups.get(dateKey(Math.max(start.getTime(), item.starts_at))).bookings.push(item);
      for (const { label, bookings } of groups.values()) {
        if (!bookings.length) continue;
        const group = node5("section", void 0, "equipment-booking-group");
        group.append(node5("h4", label));
        for (const item of bookings) {
          const article = node5("article", void 0, "template-card equipment-booking");
          article.dataset.bookingId = item.id;
          article.dataset.status = item.status;
          const range = dateKey(item.starts_at) === dateKey(item.ends_at) && item.starts_at >= start.getTime() ? displayClock.format(item.starts_at) + " \u2013 " + displayClock.format(item.ends_at) : displayTime(item.start) + " \u2013 " + displayTime(item.end);
          const meta = node5("div", void 0, "equipment-booking-time");
          meta.append(node5("strong", range), node5("span", statuses[item.status], "equipment-booking-status"));
          const content = node5("div");
          content.append(node5("p", item.purpose), node5("small", item.actor_name + " \xB7 " + item.owner.slice(0, 8)));
          if (item.actual_minutes !== null) content.append(node5("p", "\u4EBA\u5DE5\u8BB0\u5F55\u4F7F\u7528 " + Number(item.actual_minutes.toFixed(2)) + " \u5206\u949F\u3002"));
          article.append(meta, content);
          if (["owner", "editor"].includes(current.role) && item.status === "confirmed" && (current.role === "owner" || item.owner === settings2.user_id)) {
            article.append(button4("\u5904\u7406\u9884\u7EA6", async (event) => {
              if (!await mayReplace(event.currentTarget)) return;
              booking = item;
              dirty = false;
              element8("equipment-booking-action-form").reset();
              element8("equipment-booking-action-form").hidden = false;
              element8("equipment-booking-action-title").textContent = "\u5904\u7406 " + displayTime(item.start) + " \u7684\u9884\u7EA6";
              element8("equipment-actual-start").value = localInput(item.starts_at);
              element8("equipment-actual-end").value = localInput(Date.now());
              actualVisibility();
              element8("equipment-booking-action-form").scrollIntoView({ block: "start" });
              element8("equipment-booking-action").focus({ preventScroll: true });
            }));
          }
          group.append(article);
        }
        target.append(group);
      }
      if (!visible.length) {
        const empty = node5("div", void 0, "empty-result");
        empty.append(node5("p", "\u6240\u9009\u65E5\u671F\u548C\u72B6\u6001\u4E0B\u6CA1\u6709\u9884\u7EA6\u3002"));
        if (state2 !== "all") empty.append(button4("\u67E5\u770B\u5168\u90E8\u72B6\u6001", () => {
          bookingState.value = "all";
          renderBookings();
          const trigger = bookingState.nextElementSibling?.querySelector("button[role=combobox]");
          (trigger || bookingState).focus();
        }));
        target.append(empty);
      }
    }
    function showDevice(device, bookedDate = null) {
      const sameDevice = current?.id === device.id;
      current = device;
      booking = null;
      dirty = false;
      element8("equipment-create-form").hidden = true;
      element8("equipment-detail").hidden = false;
      element8("equipment-detail-title").textContent = device.code + " \xB7 " + device.name;
      element8("equipment-detail-title").tabIndex = -1;
      markCurrentDevice();
      element8("equipment-detail-summary").textContent = device.workspace + " \xB7 " + statuses[device.status] + " \xB7 \u4FEE\u8BA2 " + device.revision;
      element8("equipment-metadata").textContent = `\u578B\u53F7\uFF1A${device.model || "\u672A\u586B\u5199"}
\u5E8F\u5217\u53F7\uFF1A${device.serial || "\u672A\u586B\u5199"}
\u4F4D\u7F6E\uFF1A${device.location || "\u672A\u586B\u5199"}
\u8BF4\u660E\uFF1A${device.notes}`;
      element8("equipment-manage-form").reset();
      element8("equipment-manage-form").hidden = device.role !== "owner";
      for (const key2 of ["name", "model", "serial", "location", "notes"]) element8("equipment-edit-" + key2).value = device[key2];
      manageVisibility();
      const bookForm = element8("equipment-book-form"), canBook = ["owner", "editor"].includes(device.role) && device.status === "available";
      bookForm.reset();
      bookForm.hidden = !canBook;
      element8("equipment-jump-book").hidden = !canBook;
      element8("equipment-book-start").value = localInput(Date.now() + 36e5);
      element8("equipment-book-end").value = localInput(Date.now() + 72e5);
      if (!sameDevice || !week.value || bookedDate) week.value = bookedDate || dateKey(Date.now());
      if (!sameDevice || bookedDate) bookingState.value = "all";
      element8("equipment-booking-action-form").hidden = true;
      renderBookings();
      element8("equipment-events-count").textContent = "\u663E\u793A\u6700\u8FD1 " + device.events.length + " / " + device.events_total + " \u6761\uFF0C\u4E3B\u52A8 JSON \u5BFC\u51FA\u5305\u542B\u5168\u90E8\u8BB0\u5F55\u3002";
      const events = element8("equipment-events");
      events.replaceChildren();
      for (const event of device.events) {
        const article = node5("article", void 0, "team-event");
        article.append(node5("strong", "\u4FEE\u8BA2 " + event.revision + " \xB7 " + actions[event.kind]), node5("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8) + " \xB7 " + event.created_at), node5("pre", event.reason));
        const details = node5("details");
        details.append(node5("summary", "\u67E5\u770B\u5F53\u65F6\u8BBE\u5907\u4E0E\u9884\u7EA6"), node5("pre", JSON.stringify(event.data, null, 2)));
        article.append(details);
        events.append(article);
      }
      (bookedDate ? agenda : element8("equipment-detail")).scrollIntoView({ block: "start" });
      status("\u8BBE\u5907\u53CA\u9884\u7EA6\u5DF2\u8BFB\u53D6\uFF0C\u5B9E\u9645\u4F7F\u7528\u8BB0\u5F55\u5747\u4E3A\u4EBA\u5DE5\u7533\u62A5\u3002");
    }
    async function loadDevice(id, signal) {
      const device = await request("/api/equipment/detail", { id }, { signal });
      signal?.throwIfAborted();
      showDevice(device);
    }
    async function after(record, bookedDate) {
      dirty = false;
      await refreshList();
      showDevice(record, bookedDate);
    }
    element8("equipment-workspace").onchange = async (event) => {
      const select = event.currentTarget, next = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        workspace = next;
        select.value = workspace;
        clear();
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u6CA1\u6709\u8F6C\u79FB\u6216\u516C\u5F00\u79C1\u4EBA\u8BBE\u5907\u3002");
      });
    };
    element8("equipment-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    element8("equipment-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clear();
      element8("equipment-create-form").reset();
      element8("equipment-create-form").hidden = false;
      element8("equipment-consent-label").hidden = workspace === "private";
      element8("equipment-consent").required = workspace !== "private";
    };
    element8("equipment-create-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element8("equipment-create-form").hidden = true;
        dirty = false;
      }
    };
    element8("equipment-create-form").onsubmit = (event) => run.submit(event, async () => {
      await after(await request("/api/equipment/create", { team_id: workspace === "private" ? null : workspace, code: element8("equipment-create-code").value, ...readFields("equipment-create"), consent: element8("equipment-consent").checked }));
    });
    element8("equipment-action").onchange = manageVisibility;
    element8("equipment-manage-form").onsubmit = (event) => run.submit(event, async () => {
      await after(await request("/api/equipment/action", { id: current.id, revision: current.revision, action: element8("equipment-action").value, ...readFields("equipment-edit"), reason: element8("equipment-manage-reason").value }));
    });
    element8("equipment-book-form").onsubmit = (event) => run.submit(event, async () => {
      const start = utcInput("equipment-book-start"), end = utcInput("equipment-book-end");
      await after(await request("/api/equipment/book", { id: current.id, revision: current.revision, start, end, purpose: element8("equipment-book-purpose").value }), dateKey(start));
      status("\u9884\u7EA6\u5DF2\u4FDD\u5B58\u3002");
    });
    element8("equipment-jump-book").onclick = () => {
      const start = element8("equipment-book-start");
      start.scrollIntoView({ block: "center" });
      start.focus({ preventScroll: true });
    };
    for (const [id, days] of [["prev", -7], ["next", 7]]) element8("equipment-week-" + id).onclick = () => {
      const date2 = /* @__PURE__ */ new Date((week.value || dateKey(Date.now())) + "T00:00:00");
      week.value = dateKey(moveDate(date2, days));
      renderBookings();
    };
    element8("equipment-week-today").onclick = () => {
      week.value = dateKey(Date.now());
      renderBookings();
    };
    week.onchange = renderBookings;
    bookingState.onchange = renderBookings;
    element8("equipment-booking-action").onchange = actualVisibility;
    element8("equipment-booking-action-form").onsubmit = (event) => run.submit(event, async () => {
      const action = element8("equipment-booking-action").value;
      const device = current, appointment = booking, reason = element8("equipment-booking-reason").value;
      if (action === "cancel" && !await confirmWorkspaceAction(page, "\u53D6\u6D88\u9884\u7EA6", "\u9884\u7EA6\u65F6\u6BB5\u5C06\u5728\u53F0\u8D26\u4E2D\u91CA\u653E\uFF0C\u53D6\u6D88\u539F\u56E0\u4FDD\u7559\u5728\u5386\u53F2\u91CC\u3002")) return;
      if (current !== device || booking !== appointment) return;
      await after(await request("/api/equipment/booking-action", { id: device.id, revision: device.revision, booking_id: appointment.id, booking_revision: appointment.revision, action, reason, ...action === "complete" ? { actual_start: utcInput("equipment-actual-start"), actual_end: utcInput("equipment-actual-end") } : {} }));
      status("\u9884\u7EA6\u5904\u7406\u5DF2\u8BB0\u5F55\uFF0C\u6CA1\u6709\u8986\u76D6\u539F\u7528\u9014\u6216\u65F6\u6BB5\u3002");
    });
    element8("equipment-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadDevice(current.id));
    };
    element8("equipment-export").onclick = () => run(async () => {
      const archive = await request("/api/equipment/archive", { id: current.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-equipment-" + current.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u5355\u8BBE\u5907 JSON\uFF1B\u4E0D\u662F\u5168\u7A7A\u95F4\u5907\u4EFD\u6216\u4EEA\u5668\u539F\u59CB\u65E5\u5FD7\u3002");
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form")) dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    return { open, mayReplace };
  }

  // src/merge.mjs
  var sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  function mergeFields(base, local, remote, fields3) {
    const data = { ...remote }, conflicts = [];
    for (const field2 of fields3) {
      if (sameValue(local[field2], base[field2])) continue;
      if (!sameValue(remote[field2], base[field2]) && !sameValue(remote[field2], local[field2])) conflicts.push(field2);
      data[field2] = local[field2];
    }
    return { data, conflicts };
  }

  // web/collaboration.mjs
  var fields2 = { title: "\u6807\u9898", purpose: "\u76EE\u7684", materials: "\u6750\u6599", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA", body: "\u6B63\u6587" };
  var element9 = (id) => document.getElementById(id);
  function node6(tag3, text2) {
    const item = document.createElement(tag3);
    if (text2 !== void 0) item.textContent = text2;
    return item;
  }
  function mountCollaboration() {
    const page = node6("section");
    page.id = "collaboration-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.innerHTML = `<div class="dialog-header"><div><h1>\u5B9E\u65F6\u534F\u4F5C\u6587\u6863</h1><p>\u4E0E\u56E2\u961F\u5171\u540C\u7F16\u8F91\u6587\u5B57\uFF1B\u66F4\u65B0\u6709\u77ED\u6682\u5EF6\u8FDF\uFF0C\u51B2\u7A81\u65F6\u4FDD\u7559\u8F93\u5165\u4F9B\u6838\u5BF9\u3002</p></div><a class="button secondary" href="#teams">\u56E2\u961F\u4E0E\u8BC4\u9605</a></div><p class="cloud-warning">\u6587\u6863\u5411\u6240\u9009\u56E2\u961F\u5F00\u653E\uFF0C\u79C1\u4EBA\u5B9E\u9A8C\u4E0E\u539F\u9644\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u5171\u4EAB\u3002\u8BF7\u53EA\u586B\u5199\u5DF2\u83B7\u6388\u6743\u7684\u5185\u5BB9\u3002\u6210\u5458\u6635\u79F0\u548C\u6B63\u5728\u7F16\u8F91\u7684\u5B57\u6BB5\u5BF9\u56E2\u961F\u53EF\u89C1\uFF1B\u6B64\u5904\u4E0D\u63D0\u4F9B\u7535\u5B50\u7B7E\u7F72\u3002</p><p id="collaboration-status" class="cloud-status" role="status" aria-live="polite"></p><label>\u56E2\u961F<select id="collaboration-team"><option value="">\u9009\u62E9\u56E2\u961F</option></select></label><button id="collaboration-refresh" class="button secondary" type="button" data-optic="sync">\u5237\u65B0\u56E2\u961F\u4E0E\u6587\u6863</button><div id="collaboration-list" class="template-catalog"></div><form id="collaboration-create" hidden><h2>\u521B\u5EFA\u56E2\u961F\u534F\u4F5C\u6587\u6863</h2><label>\u9879\u76EE<select id="collaboration-project" required></select></label><label>\u6807\u9898<input id="collaboration-title-new" maxlength="200" required></label><label class="cloud-consent"><input id="collaboration-consent" type="checkbox" required>\u6211\u786E\u8BA4\u6B64\u6587\u6863\u53CA\u540E\u7EED\u6587\u5B57\u9762\u5411\u6574\u4E2A\u56E2\u961F\uFF0C\u4E0D\u5305\u542B\u672A\u6388\u6743\u79C1\u4EBA\u5185\u5BB9\u3002</label><button class="button primary">\u521B\u5EFA\u7A7A\u767D\u534F\u4F5C\u6587\u6863</button></form><section id="collaboration-editor" hidden><h2 id="collaboration-heading"></h2><p id="collaboration-presence"></p><form id="collaboration-form"></form><div class="cloud-actions"><button id="collaboration-save" class="button primary" type="button" data-optic="write">\u7ACB\u5373\u4FDD\u5B58</button><button id="collaboration-export" class="button secondary" type="button" data-optic="export">\u5BFC\u51FA\u5F53\u524D\u8F93\u5165\u526F\u672C</button></div><section id="collaboration-conflict" hidden><h3>\u76F8\u540C\u5B57\u6BB5\u51B2\u7A81\uFF0C\u81EA\u52A8\u4FDD\u5B58\u5DF2\u6682\u505C</h3><pre id="collaboration-conflict-text"></pre><button id="collaboration-use-remote" class="button secondary" type="button">\u51B2\u7A81\u5B57\u6BB5\u91C7\u7528\u56E2\u961F\u6700\u65B0\u5185\u5BB9</button><button id="collaboration-keep-local" class="button secondary" type="button">\u4FDD\u7559\u6211\u7684\u51B2\u7A81\u5B57\u6BB5\uFF0C\u91CD\u65B0\u63D0\u4EA4</button></section><details><summary>\u6700\u8FD1 50 \u4E2A\u7248\u672C\uFF08\u5B8C\u6574\u5386\u53F2\u7531\u670D\u52A1\u5668\u5907\u4EFD\u4FDD\u7559\uFF09</summary><label>\u7248\u672C<select id="collaboration-version"></select></label><button id="collaboration-version-show" type="button" class="button secondary" data-optic="history">\u67E5\u770B\u6B64\u7248\u672C</button><pre id="collaboration-version-text"></pre><button id="collaboration-version-restore" type="button" class="button secondary" hidden data-optic="undo">\u5C06\u6B64\u7248\u6587\u5B57\u4F5C\u4E3A\u65B0\u7684\u4FEE\u6539\uFF08\u4E0D\u8986\u76D6\u5386\u53F2\uFF09</button></details></section>`;
    document.querySelector("main").append(page);
    const navigation = node6("button", "\u5B9E\u65F6\u534F\u4F5C");
    navigation.className = "nav-button";
    navigation.id = "nav-collaboration";
    navigation.dataset.view = "collaboration";
    navigation.onclick = () => window.ColorLensNotebook.openPage("collaboration").catch((error) => toast(error.message, true));
    element9("nav-archive").before(navigation);
    const mobile = navigation.cloneNode(true);
    mobile.removeAttribute("id");
    mobile.onclick = navigation.onclick;
    document.querySelector(".mobile-nav").append(mobile);
    page.querySelector("h1").id = "collaboration-title-label";
    page.setAttribute("aria-labelledby", "collaboration-title-label");
    const conflictBody = node6("div");
    conflictBody.id = "collaboration-conflict-text";
    element9("collaboration-conflict-text").replaceWith(conflictBody);
    const conflictActions = node6("div");
    conflictActions.className = "cloud-actions";
    conflictActions.append(element9("collaboration-use-remote"), element9("collaboration-keep-local"));
    conflictBody.after(conflictActions);
    element9("collaboration-form").before(element9("collaboration-conflict"));
    const teamPicker = element9("collaboration-team"), pickerLabel = teamPicker.parentElement;
    const picker = node6("div");
    picker.className = "collaboration-picker";
    pickerLabel.before(picker);
    picker.append(pickerLabel, element9("collaboration-refresh"));
    const discard = node6("button", "\u653E\u5F03\u672C\u7A97\u53E3\u672A\u63D0\u4EA4\u8F93\u5165");
    discard.type = "button";
    discard.className = "button secondary";
    element9("collaboration-export").after(discard);
    discard.onclick = () => guarded(async () => {
      if (saving || deciding) {
        status("\u6B63\u5728\u6838\u5BF9\u4FDD\u5B58\u7ED3\u679C\uFF0C\u8BF7\u7A0D\u5019\u3002");
        return;
      }
      const id = record?.id;
      deciding = true;
      clearTimeout(timer);
      try {
        if (!await confirmWorkspaceAction(page, "\u653E\u5F03\u672C\u7A97\u53E3\u8F93\u5165", "\u5C06\u820D\u5F03\u672C\u7A97\u53E3\u5C1A\u672A\u63D0\u4EA4\u7684\u5185\u5BB9\u3002\u5DF2\u7ECF\u63D0\u4EA4\u7684\u4FEE\u6539\u4ECD\u4FDD\u7559\u5728\u56E2\u961F\u5386\u53F2\u4E2D\u3002", discard) || record?.id !== id || saving) return;
        pending = null;
        conflict = null;
        dirty = false;
        if (record) {
          base = record;
          setValues(record.data);
        }
        showConflict();
        status("\u5DF2\u653E\u5F03\u672C\u7A97\u53E3\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002");
      } finally {
        deciding = false;
        if (record?.id === id && dirty && !conflict && !pending && !page.hidden) timer = setTimeout(() => guarded(save), 1200);
      }
    });
    for (const field2 of ["title", "body", "purpose", "materials", "procedure", "results", "discussion"]) {
      const wrapper = node6("label", fields2[field2]), input = node6(field2 === "title" ? "input" : "textarea");
      input.id = "collaboration-" + field2;
      input.maxLength = field2 === "title" ? 200 : 2e4;
      if (field2 === "title") input.required = true;
      else input.rows = field2 === "body" ? 8 : 3;
      input.addEventListener("focus", () => {
        focus = field2;
      });
      wrapper.append(input);
      element9("collaboration-form").append(wrapper);
    }
    const back = node6("button", "\u8FD4\u56DE\u6587\u6863\u5217\u8868");
    back.id = "collaboration-back";
    back.type = "button";
    back.className = "button secondary";
    back.onclick = () => guarded(() => window.ColorLensNotebook.openPage("collaboration"));
    element9("collaboration-heading").before(back);
    element9("collaboration-heading").tabIndex = -1;
    element9("collaboration-editor").style.scrollMarginTop = "140px";
    let record = null, base = null, conflict = null, pending = null, dirty = false, saving = null, polling = false, timer = null, focus = "", blocked = false, historical = null;
    let viewSequence = 0, listSequence = 0, versionSequence = 0, conflictPreview = "", deciding = false;
    const status = (message) => {
      element9("collaboration-status").textContent = message;
    };
    const values = () => Object.fromEntries(Object.keys(fields2).map((field2) => [field2, element9("collaboration-" + field2).value]));
    const writable = () => record && ["owner", "editor"].includes(record.role) && !blocked;
    const guarded = (operation) => Promise.resolve().then(operation).catch((error) => {
      if ([401, 403, 404].includes(error.status)) {
        blocked = true;
        renderPermissions();
      }
      status(error.message + " \u5F53\u524D\u672A\u63D0\u4EA4\u8F93\u5165\u4ECD\u4FDD\u7559\uFF0C\u53EF\u4E3B\u52A8\u5BFC\u51FA\u3002");
    });
    function renderPermissions() {
      discard.disabled = Boolean(saving);
      discard.setAttribute("aria-describedby", "collaboration-status");
      for (const field2 of Object.keys(fields2)) element9("collaboration-" + field2).disabled = !writable();
      element9("collaboration-save").disabled = !writable() || Boolean(conflict);
      element9("collaboration-keep-local").disabled = !writable();
      element9("collaboration-use-remote").disabled = !writable();
    }
    function showConflict() {
      element9("collaboration-conflict").hidden = !conflict;
      const local = conflict ? values() : null;
      const entries = conflict ? conflict.fields.map((field2) => [field2, local[field2], conflict.remote.data[field2]]) : [];
      const preview = JSON.stringify(entries);
      if (conflictPreview !== preview) {
        conflictPreview = preview;
        const sections2 = entries.map(([field2, localText, remoteText]) => {
          const section = node6("section");
          section.className = "collaboration-conflict-field";
          const columns = node6("div");
          columns.className = "collaboration-conflict-columns";
          for (const [name, text2] of [["\u6211\u7684\u8F93\u5165", localText], ["\u56E2\u961F\u6700\u65B0\u7248\u672C", remoteText]]) {
            const column = node6("div");
            column.append(node6("h5", name), node6("pre", text2 || "\uFF08\u7A7A\uFF09"));
            columns.append(column);
          }
          section.append(node6("h4", fields2[field2]), columns);
          return section;
        });
        conflictBody.replaceChildren(...sections2);
      }
      renderPermissions();
    }
    function renderRecord() {
      element9("collaboration-editor").hidden = !record;
      element9("collaboration-list").hidden = Boolean(record);
      if (!record) return;
      element9("collaboration-create").hidden = true;
      element9("collaboration-heading").textContent = record.data.title + " \xB7 v" + record.revision;
      element9("collaboration-presence").textContent = record.presence.map((member) => (member.display_name || member.username) + " \xB7 " + member.id.slice(0, 8) + (member.field ? " \u6B63\u5728\u67E5\u770B/\u7F16\u8F91 " + fields2[member.field] : " \u6B63\u5728\u9605\u8BFB")).join("\uFF1B") || "\u5C1A\u65E0\u8FD1\u671F\u5728\u7EBF\u6210\u5458";
      const select = element9("collaboration-version"), previous = select.value;
      select.replaceChildren();
      for (const version of record.versions) {
        const option5 = node6("option", `v${version.revision} \xB7 ${version.actor_name} \xB7 ${version.created_at}`);
        option5.value = version.revision;
        select.append(option5);
      }
      if (record.versions.some((item) => String(item.revision) === previous)) select.value = previous;
      renderPermissions();
    }
    function setValues(data) {
      for (const field2 of Object.keys(fields2)) if (element9("collaboration-" + field2).value !== data[field2]) element9("collaboration-" + field2).value = data[field2];
    }
    async function receive(remote) {
      if (!record || remote.id !== record.id || remote.revision < record.revision) return;
      if (remote.revision !== base.revision) {
        const merged = mergeFields(base.data, values(), remote.data, Object.keys(fields2));
        setValues(merged.data);
        if (merged.conflicts.length) {
          conflict = { fields: merged.conflicts, remote };
          status("\u68C0\u6D4B\u5230\u540C\u5B57\u6BB5\u51B2\u7A81\uFF0C\u6682\u505C\u81EA\u52A8\u4FDD\u5B58\u3002\u8BF7\u6838\u5BF9\u540E\u9009\u62E9\u3002");
        } else {
          base = remote;
          conflict = null;
          dirty = !sameValue(merged.data, remote.data);
        }
        record = remote;
      } else record = remote;
      renderRecord();
      showConflict();
    }
    async function save() {
      if (deciding) throw new Error("\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u534F\u4F5C\u786E\u8BA4\u3002");
      clearTimeout(timer);
      if (saving) return saving;
      if (!dirty && !pending) return;
      if (conflict) throw new Error("\u8BF7\u5148\u89E3\u51B3\u534F\u4F5C\u5B57\u6BB5\u51B2\u7A81\uFF0C\u6216\u5BFC\u51FA\u8F93\u5165\u526F\u672C\u3002");
      if (!writable()) throw new Error("\u5F53\u524D\u89D2\u8272\u4E0D\u80FD\u4FDD\u5B58\u534F\u4F5C\u6587\u6863\u3002");
      const documentId = record.id;
      saving = (async () => {
        try {
          while ((dirty || pending) && record?.id === documentId) {
            if (conflict) throw new Error("\u8BF7\u5148\u89E3\u51B3\u534F\u4F5C\u5B57\u6BB5\u51B2\u7A81\uFF0C\u6216\u5BFC\u51FA\u8F93\u5165\u526F\u672C\u3002");
            if (!writable()) throw new Error("\u5F53\u524D\u89D2\u8272\u4E0D\u80FD\u4FDD\u5B58\u534F\u4F5C\u6587\u6863\u3002");
            if (!pending) pending = { id: documentId, base_revision: base.revision, operation_id: uid(), data: values() };
            const operation = pending;
            status("\u6B63\u5728\u4FDD\u5B58\u56E2\u961F\u4FEE\u6539\uFF0C\u8BF7\u4FDD\u7559\u5F53\u524D\u9875\u9762\u2026");
            try {
              const result = await request("/api/collaboration/save", operation, { signal: AbortSignal.timeout(2e4) });
              if (record?.id !== documentId) return;
              const local = values();
              pending = null;
              record = result;
              base = result;
              const merged = mergeFields(operation.data, local, result.data, Object.keys(fields2));
              setValues(merged.data);
              dirty = !sameValue(merged.data, result.data);
              conflict = merged.conflicts.length ? { fields: merged.conflicts, remote: result } : null;
              renderRecord();
              showConflict();
              status(dirty ? "\u6B63\u5728\u4FDD\u5B58\u540E\u7EED\u4FEE\u6539\u2026" : "\u5DF2\u4FDD\u5B58\u56E2\u961F\u7248\u672C " + result.revision + "\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u672A\u6539\u53D8\u3002");
            } catch (error) {
              if (error.detail?.remote) {
                pending = null;
                await receive(error.detail.remote);
              } else if (error.status === 409) {
                pending = null;
                await receive(await request("/api/collaboration/open", { id: operation.id }));
              }
              throw error;
            }
          }
        } finally {
          saving = null;
          renderPermissions();
        }
      })();
      renderPermissions();
      return saving;
    }
    element9("collaboration-form").oninput = () => {
      if (!writable()) return;
      dirty = true;
      clearTimeout(timer);
      if (conflict) {
        showConflict();
        status("\u5F85\u89E3\u51B3\u5B57\u6BB5\u51B2\u7A81\uFF0C\u5F53\u524D\u8F93\u5165\u5DF2\u4FDD\u7559\u5728\u9875\u9762\u3002");
        return;
      }
      status("\u6709\u672A\u63D0\u4EA4\u4FEE\u6539\uFF0C\u7B49\u5F85\u81EA\u52A8\u4FDD\u5B58\u2026");
      timer = setTimeout(() => guarded(save), 1200);
    };
    element9("collaboration-form").onsubmit = (event) => {
      event.preventDefault();
      guarded(save);
    };
    async function listing() {
      const id = teamPicker.value, ticket = ++listSequence, container = element9("collaboration-list");
      container.replaceChildren();
      element9("collaboration-create").hidden = true;
      container.removeAttribute("aria-busy");
      if (!id) {
        container.append(node6("p", "\u9009\u62E9\u56E2\u961F\u540E\u67E5\u770B\u534F\u4F5C\u6587\u6863\u3002"));
        return;
      }
      const finish = startListLoad(container);
      let result;
      try {
        result = await request("/api/collaboration/list", { team_id: id });
      } catch (error) {
        if (ticket !== listSequence) return;
        const message = node6("div");
        message.className = "template-empty";
        const details = node6("p", "\u6587\u6863\u5217\u8868\u8BFB\u53D6\u5931\u8D25\u3002" + error.message);
        details.setAttribute("role", "status");
        const retry = node6("button", "\u91CD\u65B0\u8BFB\u53D6\u6587\u6863");
        retry.className = "button secondary";
        retry.type = "button";
        retry.onclick = () => {
          if (document.activeElement === retry) element9("collaboration-refresh").focus({ preventScroll: true });
          return listing();
        };
        message.append(details, retry);
        container.append(message);
        return;
      } finally {
        if (ticket === listSequence) finish();
      }
      if (ticket !== listSequence) return;
      const projects = element9("collaboration-project");
      projects.replaceChildren(...result.projects.map((project) => new Option(project.title, project.id)));
      element9("collaboration-create").hidden = !["owner", "editor"].includes(result.role) || !result.projects.length;
      for (const item of result.documents) {
        const article = node6("article");
        article.className = "template-card";
        const button5 = node6("button", "\u6253\u5F00\u534F\u4F5C");
        button5.type = "button";
        button5.className = "button secondary";
        button5.dataset.documentId = item.id;
        button5.setAttribute("aria-label", "\u6253\u5F00\u534F\u4F5C\uFF1A" + item.title);
        button5.onclick = () => guarded(() => window.ColorLensNotebook.openPage("collaboration", item.id));
        article.append(node6("h3", item.title), node6("p", "v" + item.revision + " \xB7 " + item.updated_at), button5);
        container.append(article);
      }
      if (!result.documents.length) container.append(node6("p", result.projects.length ? "\u8FD9\u4E2A\u56E2\u961F\u6682\u65E0\u534F\u4F5C\u6587\u6863\u3002" : "\u8FD9\u4E2A\u56E2\u961F\u6682\u65E0\u534F\u4F5C\u6587\u6863\u3002\u8BF7\u5148\u5728\u56E2\u961F\u9875\u9762\u521B\u5EFA\u9879\u76EE\u3002"));
    }
    function clearVersion() {
      versionSequence++;
      historical = null;
      element9("collaboration-version-text").textContent = "";
      element9("collaboration-version-restore").hidden = true;
    }
    function closeDocument() {
      record = base = conflict = pending = null;
      dirty = blocked = false;
      focus = "";
      clearVersion();
      renderRecord();
      showConflict();
    }
    async function open(id) {
      const ticket = ++viewSequence;
      await save();
      if (ticket !== viewSequence) return;
      listSequence++;
      closeDocument();
      element9("collaboration-create").hidden = true;
      element9("collaboration-list").replaceChildren();
      element9("collaboration-list").removeAttribute("aria-busy");
      status(id ? "\u6B63\u5728\u8BFB\u53D6\u534F\u4F5C\u6587\u6863\u2026" : "\u6B63\u5728\u8BFB\u53D6\u56E2\u961F\u2026");
      const previous = teamPicker.value;
      const [teams, opened] = await Promise.all([
        request("/api/teams"),
        id ? request("/api/collaboration/open", { id }) : null
      ]);
      if (ticket !== viewSequence) return;
      teamPicker.replaceChildren(new Option("\u9009\u62E9\u56E2\u961F", ""), ...teams.items.map((team) => new Option(team.name, team.id)));
      if (opened) {
        record = base = opened;
        teamPicker.value = opened.team_id;
        setValues(opened.data);
        renderRecord();
        showConflict();
        element9("collaboration-editor").scrollIntoView({ block: "start" });
        element9("collaboration-heading").focus({ preventScroll: true });
      } else {
        if (teams.items.some((team) => team.id === previous)) teamPicker.value = previous;
        await listing();
      }
      if (ticket === viewSequence) status("\u534F\u4F5C\u6587\u5B57\u4EC5\u9762\u5411\u5DF2\u52A0\u5165\u56E2\u961F\uFF0C\u540E\u53F0\u9875\u9762\u6682\u505C\u8F6E\u8BE2\u3002");
    }
    teamPicker.onchange = () => guarded(async () => {
      const ticket = ++viewSequence;
      try {
        await save();
      } catch (error) {
        if (ticket === viewSequence && record) teamPicker.value = record.team_id;
        throw error;
      }
      if (ticket !== viewSequence) return;
      closeDocument();
      await listing();
      if (ticket === viewSequence) status("\u534F\u4F5C\u6587\u5B57\u4EC5\u9762\u5411\u5DF2\u52A0\u5165\u56E2\u961F\uFF0C\u540E\u53F0\u9875\u9762\u6682\u505C\u8F6E\u8BE2\u3002");
    });
    element9("collaboration-refresh").onclick = () => guarded(() => open(record?.id));
    element9("collaboration-create").onsubmit = (event) => {
      event.preventDefault();
      guarded(async () => {
        await save();
        const created = await request("/api/collaboration/create", { team_id: element9("collaboration-team").value, project_id: element9("collaboration-project").value, data: { title: element9("collaboration-title-new").value }, consent: element9("collaboration-consent").checked });
        element9("collaboration-consent").checked = false;
        element9("collaboration-title-new").value = "";
        await window.ColorLensNotebook.openPage("collaboration", created.id);
      });
    };
    element9("collaboration-save").onclick = () => guarded(save);
    element9("collaboration-export").onclick = () => saveBlob(new Blob([JSON.stringify({ notice: "\u5F53\u524D\u6D4F\u89C8\u5668\u8F93\u5165\u526F\u672C\uFF0C\u4E0D\u662F\u5B8C\u6574\u56E2\u961F\u5907\u4EFD\u6216\u53EF\u4FE1\u7B7E\u7F72\u3002", document_id: record?.id, base_revision: base?.revision, data: values() }, null, 2)], { type: "application/json" }), "ColorLens-collaboration-input.json");
    function resolve(useRemote) {
      if (!conflict) return;
      const local = values(), merged = mergeFields(base.data, local, conflict.remote.data, Object.keys(fields2));
      if (useRemote) for (const field2 of conflict.fields) merged.data[field2] = conflict.remote.data[field2];
      record = conflict.remote;
      base = record;
      setValues(merged.data);
      pending = null;
      conflict = null;
      dirty = !sameValue(merged.data, record.data);
      showConflict();
      status("\u5DF2\u9009\u62E9\u51B2\u7A81\u5185\u5BB9\uFF1B\u4FDD\u7559\u672C\u5730\u65F6\u9700\u518D\u6B21\u4FDD\u5B58\u5E76\u63A5\u53D7\u5E76\u53D1\u68C0\u67E5\u3002");
    }
    element9("collaboration-use-remote").onclick = () => resolve(true);
    element9("collaboration-keep-local").onclick = (event) => guarded(async () => {
      const expected = conflict, invoker = event.target.closest("button");
      if (!expected || !writable()) return;
      if (!await confirmWorkspaceAction(page, "\u4FDD\u7559\u6211\u7684\u51B2\u7A81\u5B57\u6BB5", "\u5C06\u672C\u5730\u6587\u5B57\u4F5C\u4E3A\u65B0\u7248\u672C\u63D0\u4EA4\u3002\u56E2\u961F\u65E7\u7248\u672C\u4F1A\u4FDD\u7559\u3002", invoker) || conflict !== expected || !writable()) return;
      resolve(false);
      await save();
    });
    const versionPicker = element9("collaboration-version");
    versionPicker.onchange = clearVersion;
    element9("collaboration-version-show").onclick = async () => {
      if (!record || !versionPicker.value) return;
      clearVersion();
      const ticket = versionSequence, id = record.id, revision = Number(versionPicker.value);
      const preview = element9("collaboration-version-text");
      preview.textContent = "\u6B63\u5728\u8BFB\u53D6\u7248\u672C\u2026";
      try {
        const version = await request("/api/collaboration/version", { id, revision });
        if (ticket !== versionSequence || record?.id !== id || version.document_id !== id || version.revision !== revision) return;
        historical = version;
        preview.textContent = JSON.stringify(historical, null, 2);
        element9("collaboration-version-restore").hidden = !writable();
      } catch (error) {
        if (ticket === versionSequence) preview.textContent = "\u7248\u672C\u8BFB\u53D6\u5931\u8D25\u3002" + error.message;
      }
    };
    element9("collaboration-version-restore").onclick = (event) => guarded(async () => {
      if (!writable() || historical?.document_id !== record.id || String(historical.revision) !== versionPicker.value) return;
      const version = historical;
      const currentRevision = record.revision;
      if (!await confirmWorkspaceAction(page, "\u5E94\u7528\u5386\u53F2\u7248\u672C", "\u5C06\u5F53\u524D\u9884\u89C8\u7684\u6587\u5B57\u4F5C\u4E3A\u65B0\u7248\u672C\u4FDD\u5B58\u3002\u5DF2\u6709\u7248\u672C\u5747\u53EF\u5728\u5386\u53F2\u4E2D\u67E5\u770B\u3002", event.target.closest("button")) || !writable() || historical !== version || record.revision !== currentRevision) return;
      setValues(version.data);
      dirty = true;
      await save();
    });
    setInterval(() => {
      if (page.hidden || document.hidden || !record || saving || polling || blocked || pending || deciding) return;
      const ticket = viewSequence, id = record.id;
      polling = true;
      guarded(async () => {
        try {
          const remote = await request("/api/collaboration/poll", { id, field: focus }, { signal: AbortSignal.timeout(1e4) });
          if (ticket !== viewSequence || deciding) return;
          await receive(remote);
          if (dirty && !conflict) await save();
        } catch (error) {
          if (ticket === viewSequence) throw error;
        } finally {
          polling = false;
        }
      });
    }, 2500);
    window.addEventListener("beforeunload", (event) => {
      if (dirty || pending || saving) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    return { open, flush: save, leave() {
      viewSequence++;
      listSequence++;
      clearVersion();
    } };
  }

  // web/interoperability.mjs
  function mountInteroperability() {
    const section = document.createElement("section");
    section.className = "guide-chapter";
    section.innerHTML = '<h2>\u79BB\u7EBF\u5DE5\u4F5C\u533A\u4E0E\u6807\u51C6 ELN</h2><p>\u79C1\u4EBA\u8349\u7A3F\u53EF\u5728\u72EC\u7ACB\u52A0\u5BC6\u5DE5\u4F5C\u533A\u7F13\u5B58\u3001\u65AD\u7F51\u7F16\u8F91\u5E76\u8054\u7F51\u540C\u6B65\u3002\u8BF7\u5728\u542F\u7528\u65F6\u8BBE\u7F6E\u72EC\u7ACB\u5BC6\u7801\uFF1B\u5FD8\u8BB0\u5BC6\u7801\u6216\u6D4F\u89C8\u5668\u6E05\u7406\u4F1A\u4E22\u5931\u672A\u540C\u6B65\u4FEE\u6539\u3002\u5E93\u5B58\u4E0E\u9884\u7EA6\u4E0D\u79BB\u7EBF\u6392\u961F\u3002</p><a class="button secondary" id="open-offline-workspace" href="/offline.html">\u8FDB\u5165\u52A0\u5BC6\u79BB\u7EBF\u5DE5\u4F5C\u533A</a><h3>\u6807\u51C6 .eln \u4EA4\u6362</h3><p>\u5BFC\u51FA\u57FA\u4E8E\u5355\u76EE\u5F55 RO-Crate 1.1\uFF0C\u542B\u8BB0\u5F55\u6587\u5B57\u3001\u539F\u9644\u4EF6\u548C\u955C\u6790\u6765\u6E90 JSON\uFF1B\u4E0D\u662F\u628A\u73B0\u6709 ZIP \u6539\u6269\u5C55\u540D\u3002\u53EF\u5BFC\u5165\u57FA\u7840 Dataset/\u672C\u5730\u6587\u4EF6\uFF1B\u5916\u90E8 HTML \u6309\u6587\u5B57\u4FDD\u7559\uFF0C\u4E0D\u6267\u884C\u811A\u672C\u6216\u8054\u7F51\u53D6\u8D44\u6E90\u3002\u81EA\u5B9A\u4E49 JSON-LD \u8BED\u4E49\u3001\u7B7E\u540D\u548C\u5176\u4ED6\u5382\u5546\u7684\u539F\u751F\u6743\u9650\u4E0D\u80FD\u5B8C\u6574\u8F6C\u6362\u3002</p><div class="cloud-actions"><button id="eln-export-all" class="button secondary" type="button" data-optic="export">\u5BFC\u51FA\u6211\u7684\u5168\u90E8\u5B9E\u9A8C .eln</button><button id="eln-export-current" class="button secondary" type="button" data-optic="export">\u5BFC\u51FA\u5F53\u524D\u5B9E\u9A8C .eln</button></div><label>\u9009\u62E9 .eln\uFF08\u6700\u5927 128 MB\uFF09<input id="eln-import-file" type="file" accept=".eln,application/vnd.eln+zip"></label><button id="eln-inspect" class="button secondary" type="button">\u6821\u9A8C\u5E76\u9884\u89C8\u5BFC\u5165\u8303\u56F4</button><pre id="eln-preview" hidden></pre><label class="cloud-consent"><input id="eln-consent" type="checkbox">\u6211\u786E\u8BA4\u8D44\u6599\u6388\u6743\u5E76\u540C\u610F\u5728\u672C\u8D26\u53F7\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u4E0D\u8986\u76D6\u539F\u8BB0\u5F55\uFF0C\u6765\u6E90\u5386\u53F2\u4E0D\u662F\u539F\u751F\u53EF\u4FE1\u5BA1\u6838\u3002</label><button id="eln-import" class="button primary" type="button" disabled data-optic="import">\u786E\u8BA4\u5BFC\u5165\u65B0\u526F\u672C</button><p id="eln-status" role="status" aria-live="polite"></p><h3>\u5168\u5E73\u53F0\u707E\u96BE\u6062\u590D</h3><p>\u7531\u6301\u6709\u670D\u52A1\u5668\u6743\u9650\u7684\u6240\u6709\u8005\u8FD0\u884C\u968F\u6E90\u7801\u63D0\u4F9B\u7684\u52A0\u5BC6\u5907\u4EFD/\u6062\u590D\u5DE5\u5177\uFF0C\u5305\u542B\u8D26\u53F7\u3001\u9644\u4EF6\u3001\u6240\u6709\u4E1A\u52A1\u8868\u3001\u8FD0\u884C\u7248\u672C\u53CA\u8BA4\u8BC1\u5BC6\u94A5\uFF1B\u4E0D\u662F\u8BA9\u666E\u901A\u7BA1\u7406\u5458\u4E0B\u8F7D\u522B\u4EBA\u79C1\u4EBA\u5B9E\u9A8C\u3002\u6062\u590D\u5148\u6821\u9A8C\u81F3\u65B0\u7684\u9694\u79BB\u6570\u636E\u5E93\uFF0C\u4E0D\u63D0\u4F9B\u7F51\u9875\u4E00\u952E\u8986\u76D6\u751F\u4EA7\u3002\u64CD\u4F5C\u4E0E\u6F14\u7EC3\u7ED3\u679C\u89C1\u4EA4\u4ED8\u76EE\u5F55\u4E2D\u7684\u6062\u590D\u8BF4\u660E\u3002</p>';
    document.getElementById("note-backup-dialog").append(section);
    let inspected = null, busy = false;
    const element11 = (id) => document.getElementById(id), status = (value) => {
      element11("eln-status").textContent = value;
    }, run = (operation) => {
      if (busy) return;
      busy = true;
      section.inert = true;
      Promise.resolve().then(() => window.ColorLensNotebook.flush()).then(operation).catch((error) => status(error.message + " \u5DF2\u5BFC\u5165\u526F\u672C\u53EF\u80FD\u4FDD\u7559\uFF0C\u8BF7\u6838\u5BF9\u540E\u518D\u91CD\u8BD5\u3002")).finally(() => {
        busy = false;
        section.inert = false;
      });
    };
    element11("open-offline-workspace").onclick = (event) => {
      event.preventDefault();
      run(async () => {
        location.href = "/offline.html";
      });
    };
    element11("eln-export-all").onclick = () => run(async () => {
      const owner = window.COLORLENS.user?.id;
      if (!await window.ColorLensConfirmAction("\u5BFC\u51FA\u5168\u90E8\u5B9E\u9A8C", "ELN \u4F1A\u4E0B\u8F7D\u5168\u90E8\u5B9E\u9A8C\u7684\u539F\u9644\u4EF6\u4E0E\u6765\u6E90\u5386\u53F2\u3002\u6587\u4EF6\u672A\u52A0\u5BC6\u3002") || window.COLORLENS.user?.id !== owner) return;
      await downloadEln(null, status);
      status("\u5DF2\u5BFC\u51FA\u5168\u90E8\u5B9E\u9A8C ELN\u3002");
    });
    element11("eln-export-current").onclick = () => run(async () => {
      const entry = window.ColorLensNotebook.getEntry();
      if (!entry) throw new Error("\u8BF7\u5148\u6253\u5F00\u4E00\u4EFD\u5B9E\u9A8C\uFF0C\u518D\u8FD4\u56DE\u6B64\u9875\u5BFC\u51FA\u5F53\u524D\u5B9E\u9A8C\u3002");
      await downloadEln(entry.id, status);
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u6B64\u5B9E\u9A8C ELN\u3002");
    });
    function invalidate() {
      inspected = null;
      element11("eln-preview").hidden = true;
      element11("eln-consent").checked = false;
      element11("eln-import").disabled = true;
    }
    element11("eln-import-file").onchange = invalidate;
    element11("eln-inspect").onclick = () => run(async () => {
      invalidate();
      const file = element11("eln-import-file").files[0];
      if (!file || file.size > 128 * 1048576) throw new Error("\u8BF7\u9009\u62E9 128 MB \u4EE5\u5185\u7684 .eln \u6587\u4EF6\u3002");
      inspected = await inspectEln(new Uint8Array(await file.arrayBuffer()));
      element11("eln-preview").textContent = JSON.stringify({ records: inspected.sources.map((source) => ({ title: source.entry.data.title, attachments: source.entry.attachments.length })), warnings: inspected.warnings, notice: "\u5C1A\u672A\u4E0A\u4F20\u3002\u786E\u8BA4\u540E\u9010\u6761\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u4E2D\u65AD\u65F6\u5DF2\u521B\u5EFA\u526F\u672C\u4FDD\u7559\u3002" }, null, 2);
      element11("eln-preview").hidden = false;
      status("\u672C\u5730\u6821\u9A8C\u5B8C\u6210\uFF0C\u5C1A\u672A\u5BFC\u5165\u6216\u4E0A\u4F20\u3002");
    });
    element11("eln-consent").onchange = () => {
      element11("eln-import").disabled = !inspected || !element11("eln-consent").checked;
    };
    element11("eln-import").onclick = () => run(async () => {
      if (!inspected || !element11("eln-consent").checked) throw new Error("\u8BF7\u5148\u6821\u9A8C\u548C\u6388\u6743\u3002");
      const result = await importEln(inspected, status);
      invalidate();
      status("\u5DF2\u5BFC\u5165 " + result.imported + " \u4EFD\u65B0\u526F\u672C\uFF0C\u539F\u8BB0\u5F55\u672A\u8986\u76D6\u3002");
    });
  }

  // web/ai-workspace.mjs
  function mountAiWorkspace() {
    const page = document.createElement("section");
    page.id = "ai-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "ai-page-title");
    page.innerHTML = `
    <header class="dialog-header">
      <div><h1 id="ai-page-title">AI \u5206\u6790</h1><p>\u7528 DeepSeek \u89E3\u8BFB\u7ED3\u679C\u3001\u6392\u67E5\u5F02\u5E38\u6216\u8D77\u8349\u5B9E\u9A8C\u62A5\u544A\u3002</p></div>
      <a class="button secondary" href="#notebook">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a>
    </header>
    <div class="ai-workspace-body">
      <section class="ai-entry-panel">
        <h2>\u9009\u62E9\u5B9E\u9A8C\u8BB0\u5F55</h2>
        <div class="cloud-actions ai-search-row">
          <label class="ai-entry-search">\u641C\u7D22\u6211\u7684\u5B9E\u9A8C<input id="ai-entry-search" type="search" maxlength="200" placeholder="\u8F93\u5165\u6807\u9898\u3001\u6B63\u6587\u6216\u6807\u7B7E\u2026"></label>
          <button id="ai-entry-refresh" type="button" class="button secondary" data-optic="find">\u641C\u7D22</button>
        </div>
        <label>\u5F53\u524D\u8D26\u53F7\u7684\u5B9E\u9A8C<select id="ai-entry-select" disabled><option value="">\u6B63\u5728\u8BFB\u53D6\u2026</option></select></label>
        <p id="ai-entry-status" class="cloud-status" role="status"></p>
        <div class="cloud-actions" id="ai-entry-pagination" hidden>
          <button id="ai-entry-prev" class="button secondary" disabled data-optic="back">\u4E0A\u4E00\u9875</button>
          <button id="ai-entry-next" class="button secondary" disabled data-optic="next">\u4E0B\u4E00\u9875</button>
        </div>
        <div class="cloud-actions"><button id="ai-entry-open" class="button primary" disabled data-optic="graph">\u6253\u5F00 AI \u52A9\u624B</button><a class="button secondary" href="#notebook">\u53BB\u8BB0\u5F55\u5B9E\u9A8C</a></div>
      </section>
      <section class="ai-conversation" aria-label="\u5206\u6790\u4E0E\u8FFD\u95EE">
        <div id="ai-workbench" class="ai-workbench"></div>
        <div id="ai-workbench-empty" class="ai-conversation-empty">
          <div class="ai-start-heading">
            <h2>\u5F00\u59CB\u4E00\u6B21\u5B9E\u9A8C\u5206\u6790</h2>
            <p>\u9009\u597D\u5206\u6790\u7C7B\u578B\u548C\u5B9E\u9A8C\uFF0C\u9884\u89C8\u672C\u6B21\u53D1\u9001\u7684\u8D44\u6599\u3002</p>
          </div>
          <div class="ai-start-actions" role="group" aria-label="\u9009\u62E9\u5206\u6790\u7C7B\u578B">
            <button type="button" class="button secondary" aria-pressed="true" data-ai-start-task="full">\u5B8C\u6574\u590D\u76D8</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="interpret">\u7ED3\u679C\u89E3\u8BFB</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="anomaly">\u5F02\u5E38\u6392\u67E5</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="report">\u62A5\u544A\u8349\u7A3F</button>
          </div>
          <section class="ai-recent" aria-labelledby="ai-recent-heading">
            <h3 id="ai-recent-heading">\u6700\u8FD1\u66F4\u65B0\u7684\u5B9E\u9A8C</h3>
            <p id="ai-recent-status" role="status">\u6B63\u5728\u8BFB\u53D6\u6700\u8FD1\u5B9E\u9A8C\u2026</p>
            <ul id="ai-recent-list" aria-busy="true"></ul>
            <button type="button" class="button secondary" id="ai-recent-retry" hidden data-optic="sync">\u91CD\u65B0\u8BFB\u53D6\u6700\u8FD1\u5B9E\u9A8C</button>
          </section>
        </div>
      </section>
      <aside class="ai-service-details">
        <h2>\u670D\u52A1\u72B6\u6001</h2><p id="ai-service-status" class="cloud-status" role="status">\u6B63\u5728\u68C0\u67E5\u670D\u52A1\u7AEF\u914D\u7F6E\u2026</p><button type="button" class="button secondary" id="ai-service-retry" hidden data-optic="sync">\u91CD\u65B0\u68C0\u67E5\u670D\u52A1</button>
        <h2>\u53D1\u9001\u524D\u786E\u8BA4</h2><p>\u9009\u62E9\u6587\u5B57\u3001\u6570\u503C\u5FEB\u7167\u6216\u56FE\u7247\uFF0C\u9884\u89C8\u5185\u5BB9\u5E76\u6388\u6743\u672C\u6B21\u53D1\u9001\u3002\u56FE\u7247\u9700\u8981\u5355\u72EC\u6388\u6743\u3002AI \u8349\u7A3F\u4FDD\u5B58\u5728\u5B9E\u9A8C\u8BB0\u5F55\u65C1\uFF0C\u53EF\u968F\u65F6\u6838\u5BF9\u539F\u59CB\u7ED3\u679C\u3002</p>
      </aside>
    </div>`;
    document.querySelector("main").append(page);
    const element11 = (id) => page.querySelector("#" + id), search = element11("ai-entry-search"), select = element11("ai-entry-select"), status = element11("ai-entry-status"), launch = element11("ai-entry-open");
    const recentList = element11("ai-recent-list"), recentStatus = element11("ai-recent-status"), recentRetry = element11("ai-recent-retry");
    const taskButtons = [...page.querySelectorAll("[data-ai-start-task]")];
    let task = "full", opening = false;
    let offset = 0, sequence = 0, recentSequence = 0, preferred = null, assistant;
    function selectTask(value) {
      task = value;
      taskButtons.forEach((button5) => button5.setAttribute("aria-pressed", String(button5.dataset.aiStartTask === value)));
    }
    taskButtons.forEach((button5) => {
      button5.onclick = () => selectTask(button5.dataset.aiStartTask);
    });
    function renderRecent(entries) {
      const rows2 = entries.slice(0, 3).map((entry) => {
        const item = document.createElement("li");
        const button5 = document.createElement("button");
        const title = document.createElement("strong");
        const details = document.createElement("small");
        button5.type = "button";
        button5.className = "button secondary";
        title.textContent = entry.data.title;
        details.textContent = `${entry.data.date} \xB7 ${entry.data.status === "complete" ? "\u5DF2\u5B8C\u6210" : "\u8FDB\u884C\u4E2D"}`;
        button5.append(title, details);
        button5.onclick = () => openExperiment(entry.id);
        item.append(button5);
        return item;
      });
      recentList.replaceChildren(...rows2);
      recentList.removeAttribute("aria-busy");
      recentStatus.hidden = rows2.length > 0;
      recentStatus.textContent = rows2.length ? "" : "\u8FD8\u6CA1\u6709\u5B9E\u9A8C\u8BB0\u5F55\u3002";
      if (document.activeElement === recentRetry) (recentList.querySelector("button") || element11("ai-entry-refresh")).focus();
      recentRetry.hidden = true;
    }
    async function list() {
      const ticket = ++sequence;
      const keyword = search.value.trim();
      const recentTicket = offset === 0 && !keyword ? ++recentSequence : 0;
      let listLoaded = false;
      launch.disabled = true;
      select.disabled = true;
      element11("ai-entry-prev").disabled = true;
      element11("ai-entry-next").disabled = true;
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u8D26\u53F7\u7684\u5B9E\u9A8C\u2026";
      if (recentTicket) {
        recentList.setAttribute("aria-busy", "true");
        recentStatus.hidden = false;
        recentStatus.textContent = recentList.childElementCount ? "\u6B63\u5728\u66F4\u65B0\u6700\u8FD1\u5B9E\u9A8C\u2026" : "\u6B63\u5728\u8BFB\u53D6\u6700\u8FD1\u5B9E\u9A8C\u2026";
      }
      try {
        const query2 = new URLSearchParams({ q: keyword, offset: String(offset) }), result = await request("/api/notebook?" + query2);
        listLoaded = true;
        if (recentTicket && recentTicket === recentSequence) renderRecent(result.entries);
        if (ticket !== sequence) return;
        select.replaceChildren(new Option("\u8BF7\u9009\u62E9\u4E00\u6761\u5B9E\u9A8C\u8BB0\u5F55", ""));
        for (const entry of result.entries) select.add(new Option(entry.data.title + " \xB7 " + entry.data.date + " \xB7 " + (entry.data.status === "complete" ? "\u5DF2\u5B8C\u6210" : "\u8FDB\u884C\u4E2D"), entry.id));
        if (preferred && !result.entries.some((entry) => entry.id === preferred)) {
          const entry = await request("/api/notebook/entry/" + preferred);
          if (ticket !== sequence) return;
          if (!entry.deleted) select.add(new Option(entry.data.title + " \xB7 \u5F53\u524D\u9009\u62E9", entry.id));
        }
        select.value = preferred || "";
        preferred = null;
        select.disabled = select.options.length < 2;
        launch.disabled = !select.value;
        element11("ai-entry-prev").disabled = offset === 0;
        element11("ai-entry-next").disabled = offset + 40 >= result.total;
        element11("ai-entry-pagination").hidden = offset === 0 && result.total <= 40;
        status.textContent = result.total ? `\u627E\u5230 ${result.total} \u6761\u5B9E\u9A8C \xB7 \u672C\u9875 ${result.entries.length} \u6761` : keyword ? "\u6CA1\u6709\u627E\u5230\u5339\u914D\u7684\u5B9E\u9A8C\uFF0C\u8BF7\u4FEE\u6539\u641C\u7D22\u6761\u4EF6\u3002" : "\u6682\u65E0\u5B9E\u9A8C\u3002\u8BF7\u5148\u8BB0\u5F55\u5B9E\u9A8C\u6216\u5728\u5206\u6790\u5DE5\u5177\u4E2D\u4FDD\u5B58\u4E00\u6B21\u7ED3\u679C\uFF0C\u518D\u56DE\u6765\u9009\u62E9\u3002";
      } catch (error) {
        if (!listLoaded && recentTicket && recentTicket === recentSequence) {
          recentList.removeAttribute("aria-busy");
          recentStatus.textContent = recentList.childElementCount ? "\u6700\u8FD1\u5B9E\u9A8C\u66F4\u65B0\u5931\u8D25\u3002\u4EE5\u4E0B\u4E3A\u4E0A\u6B21\u8BFB\u53D6\u7684\u8BB0\u5F55\u3002" : "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u6700\u8FD1\u5B9E\u9A8C\u3002";
          recentRetry.hidden = false;
        }
        if (ticket !== sequence) return;
        select.replaceChildren(new Option("\u8BFB\u53D6\u5931\u8D25\uFF0C\u8BF7\u641C\u7D22 / \u5237\u65B0\u91CD\u8BD5", ""));
        status.textContent = error.message;
      }
    }
    select.onchange = () => {
      launch.disabled = !select.value;
    };
    const refresh = () => {
      offset = 0;
      preferred = null;
      return list();
    };
    element11("ai-entry-refresh").onclick = refresh;
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        refresh();
      }
    });
    recentRetry.onclick = () => {
      search.value = "";
      search.dispatchEvent(new Event("change"));
      refresh();
    };
    element11("ai-entry-prev").onclick = () => {
      offset = Math.max(0, offset - 40);
      list();
    };
    element11("ai-entry-next").onclick = () => {
      offset += 40;
      list();
    };
    async function openExperiment(id) {
      if (!id || opening) return;
      opening = true;
      launch.disabled = true;
      try {
        await window.ColorLensNotebook.openPage("ai", id);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        opening = false;
        launch.disabled = !select.value;
      }
    }
    launch.onclick = () => openExperiment(select.value);
    let serviceTicket = 0;
    async function service() {
      const ticket = ++serviceTicket;
      element11("ai-service-retry").hidden = true;
      element11("ai-service-status").textContent = "\u6B63\u5728\u68C0\u67E5\u670D\u52A1\u7AEF\u914D\u7F6E\u2026";
      try {
        const result = await request("/api/ai/status", {});
        if (ticket !== serviceTicket) return;
        const state2 = result.configured ? "\u670D\u52A1\u7AEF\u5DF2\u914D\u7F6E DeepSeek" : "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E DeepSeek\uFF0C\u8BF7\u8054\u7CFB\u7BA1\u7406\u5458";
        const support = result.supports_images === true ? " \xB7 \u652F\u6301\u56FE\u7247" : result.supports_images === false ? " \xB7 \u652F\u6301\u6587\u5B57\u548C\u6570\u503C" : "";
        element11("ai-service-status").textContent = `${state2} \xB7 ${result.model}${support} \xB7 \u4ECA\u65E5\u8D26\u53F7 ${result.user_used}/${result.user_limit} \u6B21\uFF0C\u5168\u7AD9 ${result.global_used}/${result.global_limit} \u6B21\uFF08UTC \u65E5\u671F\uFF09\u3002`;
      } catch (error) {
        if (ticket !== serviceTicket) return;
        element11("ai-service-status").textContent = "\u670D\u52A1\u72B6\u6001\u8BFB\u53D6\u5931\u8D25\u3002" + error.message;
        element11("ai-service-retry").hidden = false;
      }
    }
    element11("ai-service-retry").onclick = service;
    return {
      connect(value) {
        assistant = value;
      },
      refreshService: service,
      leave() {
        sequence++;
        recentSequence++;
        serviceTicket++;
        selectTask("full");
        assistant?.close("inline");
      },
      closeModal() {
        assistant?.close("modal");
      },
      reset() {
        sequence++;
        recentSequence++;
        serviceTicket++;
        assistant?.close();
        selectTask("full");
        recentList.replaceChildren();
        recentList.removeAttribute("aria-busy");
        recentStatus.hidden = false;
        recentStatus.textContent = "";
        recentRetry.hidden = true;
        select.replaceChildren(new Option("\u8BF7\u9009\u62E9\u4E00\u6761\u5B9E\u9A8C\u8BB0\u5F55", ""));
        select.disabled = true;
        launch.disabled = true;
      },
      async open(id, snapshotId) {
        assistant?.close("inline");
        offset = 0;
        preferred = id || window.ColorLensNotebook.getEntry()?.id || null;
        search.value = "";
        search.dispatchEvent(new Event("change"));
        await Promise.all([list(), service(), id && assistant?.openInline(id, snapshotId, task)]);
      }
    };
  }

  // web/ai-review.mjs
  function usageLabel({ usage } = {}) {
    return usage ? `Token ${usage.total_tokens} \xB7 \u8F93\u5165 ${usage.prompt_tokens} / \u8F93\u51FA ${usage.completion_tokens}` : "\u4F9B\u5E94\u5546\u672A\u8FD4\u56DE\u53EF\u6838\u5BF9\u7684 Token \u7528\u91CF";
  }
  var aiLabels = { summary: "\u6458\u8981 \xB7 AI \u8349\u7A3F", evidence: "\u6A21\u578B\u5F15\u7528\u7684\u5B9E\u9A8C\u4F9D\u636E", issues: "\u6A21\u578B\u8BC6\u522B\u7684\u5F02\u5E38", hypotheses: "\u5F85\u9A8C\u8BC1\u539F\u56E0\u5047\u8BBE", next_steps: "\u4E0B\u4E00\u6B65\u9A8C\u8BC1\u5EFA\u8BAE", report_draft: "\u5B9E\u9A8C\u62A5\u544A\u8349\u7A3F", missing_info: "\u8FD8\u7F3A\u54EA\u4E9B\u4FE1\u606F" };
  function reviewLabels(result) {
    return result.summary_source === "local_quality" ? { ...aiLabels, summary: "\u6458\u8981 \xB7 ColorLens \u672C\u5730\u8D28\u68C0" } : aiLabels;
  }
  function reviewText(run, metadata) {
    const { result, sources } = run;
    const body = result.report_draft || Object.entries(reviewLabels(result)).flatMap(([key2, title]) => {
      const value = result[key2];
      if (!value?.length) return [];
      return [title + "\n" + (Array.isArray(value) ? value.join("\n") : value)];
    }).join("\n\n");
    const heading = result.summary_source === "local_quality" ? "ColorLens \xB7 \u672C\u5730\u8D28\u68C0\u53CA AI \u7247\u6BB5\uFF0C\u987B\u4EBA\u5DE5\u6838\u5BF9" : "ColorLens \xB7 AI \u8349\u7A3F\uFF0C\u987B\u4EBA\u5DE5\u6838\u5BF9";
    return [
      heading,
      result.quality_notice,
      metadata,
      `\u5B9E\u9A8C ${run.entry_id} \xB7 \u8BF7\u6C42 ${run.input_hash}`,
      sources?.analyses?.length ? "\u6570\u503C\u5FEB\u7167 " + sources.analyses.join("\u3001") : "",
      body
    ].filter(Boolean).join("\n\n");
  }
  function reviewTools(container, run, regenerate, status) {
    const { result, model, created_at, revision } = run;
    const meta = document.createElement("p");
    meta.className = "cloud-status";
    meta.textContent = `${model} \xB7 ${created_at} \xB7 \u7248\u672C ${revision} \xB7 ${usageLabel(result)}`;
    container.prepend(meta);
    if (result.quality_notice) {
      const warning = document.createElement("strong");
      warning.className = "cloud-warning";
      warning.textContent = result.quality_notice;
      container.prepend(warning);
    }
    if (!regenerate) return;
    const actions2 = document.createElement("div");
    actions2.className = "cloud-actions";
    function action(id, label, handler) {
      const button5 = document.createElement("button");
      button5.type = "button";
      button5.id = id;
      button5.className = "button secondary";
      button5.textContent = label;
      button5.onclick = handler;
      actions2.append(button5);
    }
    const report = result.report_draft;
    const content = reviewText(run, meta.textContent);
    action("ai-copy", report ? "\u590D\u5236\u62A5\u544A" : "\u590D\u5236\u89E3\u8BFB", async () => {
      try {
        await navigator.clipboard.writeText(content);
        status.textContent = "\u5DF2\u590D\u5236\u8349\u7A3F\u53CA\u6765\u6E90\u3002";
      } catch {
        status.textContent = "\u526A\u8D34\u677F\u4E0D\u53EF\u7528\uFF0C\u53EF\u5BFC\u51FA\u6587\u672C\u3002";
      }
    });
    action("ai-text-export", report ? "\u5BFC\u51FA\u62A5\u544A" : "\u5BFC\u51FA\u89E3\u8BFB", () => saveBlob(new Blob([content], { type: "text/plain;charset=utf-8" }), `ColorLens-${run.id}.txt`));
    action("ai-regenerate", "\u91CD\u65B0\u751F\u6210\u2026", regenerate);
    container.append(actions2);
  }
  function mountTutor(dialog2, render, readLesson) {
    const view2 = dialog2("lesson-ai", "DeepSeek \xB7 \u6559\u5B66\u52A9\u624B", `<strong class="cloud-warning">SIMULATED / \u6559\u5B66\u6A21\u62DF\u6570\u636E</strong>
    <p id="lesson-ai-quota"></p><label>\u8BFE\u5802\u95EE\u9898\uFF08\u53EF\u9009\uFF09<textarea id="lesson-question" rows="2" maxlength="500" placeholder="\u5F53\u524D\u6B65\u9AA4\u6709\u54EA\u4E9B\u5E38\u89C1\u8BEF\u5DEE\uFF1F"></textarea></label>
    <button id="lesson-preview" class="button secondary">\u9884\u89C8\u672C\u6B65\u6570\u636E</button><pre id="lesson-context" hidden></pre>
    <label class="cloud-consent" hidden><input type="checkbox" id="lesson-allow">\u5141\u8BB8\u5C06\u4EE5\u4E0A\u6A21\u62DF\u8BFB\u6570\u3001\u6B65\u9AA4\u548C\u95EE\u9898\u53D1\u9001\u7ED9 DeepSeek\uFF0C\u72EC\u7ACB\u4FDD\u5B58\u8BFE\u5802\u8BB0\u5F55\u3002\u4E0E\u79D1\u7814\u89E3\u8BFB\u5171\u7528\u989D\u5EA6\u3002</label>
    <button class="button primary" id="lesson-send" disabled>\u786E\u8BA4\u53D1\u9001</button>
    <p class="cloud-status" role="status"></p><div class="ai-output"></div>`);
    view2.setAttribute("aria-labelledby", "tutor-heading");
    view2.querySelector("h2").id = "tutor-heading";
    const get = (sel) => view2.querySelector(sel), question = get("#lesson-question"), preview = get("#lesson-preview"), allow = get("#lesson-allow");
    const send = get("#lesson-send"), status = get("[role=status]"), output = get(".ai-output"), detail = get("pre");
    let sequence = 0, prepared = null, revision = 0, sessionId = null, running = false, configured = false, restriction = "\u5C1A\u672A\u786E\u8BA4\u670D\u52A1\u72B6\u6001";
    function invalidate() {
      ++sequence;
      prepared = null;
      allow.checked = false;
      allow.parentElement.hidden = true;
      send.disabled = true;
      detail.hidden = true;
      detail.textContent = "";
      preview.disabled = running;
    }
    const active = () => view2.open && window.ColorLensLesson.active;
    const payload = () => ({ task: "teaching", id: sessionId, revision, lesson: readLesson(), question: question.value });
    question.oninput = () => {
      invalidate();
      status.textContent = "\u95EE\u9898\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8\u3002";
    };
    allow.onchange = () => {
      send.disabled = !(prepared && configured && allow.checked && !running);
    };
    preview.onclick = async () => {
      if (!active() || running) return;
      invalidate();
      const ticket = sequence;
      preview.disabled = true;
      status.textContent = "\u6B63\u5728\u51C6\u5907\u672C\u6B65\u8BFB\u6570\u2026";
      try {
        revision++;
        const data = payload(), response = await request("/api/ai/preview", data);
        if (!active() || sequence !== ticket) return;
        detail.textContent = JSON.stringify(response.context, null, 2);
        detail.hidden = false;
        prepared = { data, hash: response.preview_hash };
        allow.parentElement.hidden = false;
        status.textContent = configured ? "\u8BF7\u6838\u5BF9\u5E76\u6388\u6743\u672C\u6B21\u53D1\u9001\u3002" : `\u4EC5\u9884\u89C8 \xB7 ${restriction}\uFF0C\u672A\u53D1\u9001\u8D44\u6599\u3002`;
      } catch (e) {
        if (ticket === sequence) status.textContent = e.message;
      } finally {
        if (ticket === sequence) preview.disabled = false;
      }
    };
    send.onclick = async () => {
      if (!active() || !prepared || send.disabled || running) return;
      if (JSON.stringify(prepared.data) !== JSON.stringify(payload())) {
        invalidate();
        status.textContent = "\u7EC3\u4E60\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8\u3002";
        return;
      }
      const body = { ...prepared.data, preview_hash: prepared.hash, consent: true };
      running = true;
      invalidate();
      const ticket = sequence;
      question.disabled = true;
      output.replaceChildren();
      status.textContent = "\u6B63\u5728\u8BF7\u6C42\u6559\u5B66\u89E3\u8BFB\u2026";
      try {
        const run = await request("/api/ai/run", body);
        if (!active() || sequence !== ticket) return;
        render(output, run.result);
        reviewTools(output, run);
        status.textContent = run.result.partial ? "\u53EF\u590D\u6838\u7684\u7247\u6BB5\u5DF2\u4FDD\u5B58\u5230\u72EC\u7ACB\u6559\u5B66\u8BB0\u5F55\u4E2D\u3002" : "\u672C\u6B65\u53CD\u9988\u5DF2\u4FDD\u5B58\u5728\u72EC\u7ACB\u6559\u5B66\u8BB0\u5F55\u4E2D\u3002";
      } catch (e) {
        if (ticket === sequence) status.textContent = e.message;
      } finally {
        running = false;
        question.disabled = false;
        preview.disabled = false;
        if (active()) quota();
      }
    };
    async function quota() {
      const id = sessionId;
      configured = false;
      restriction = "\u5C1A\u672A\u786E\u8BA4\u670D\u52A1\u72B6\u6001";
      allow.disabled = true;
      allow.onchange();
      try {
        const q = await request("/api/ai/status", {});
        if (!active() || sessionId !== id) return;
        restriction = !q.configured ? "\u5C1A\u672A\u914D\u7F6E\u5BC6\u94A5" : q.user_used >= q.user_limit || q.global_used >= q.global_limit ? "\u4ECA\u65E5\u989D\u5EA6\u5DF2\u7528\u5B8C" : "";
        configured = !restriction;
        get("#lesson-ai-quota").textContent = `${q.model} \xB7 \u4ECA\u65E5 ${q.user_used}/${q.user_limit} \xB7 ${restriction || "\u670D\u52A1\u5DF2\u914D\u7F6E"}`;
        if (prepared) status.textContent = configured ? "\u8BF7\u6838\u5BF9\u5E76\u6388\u6743\u672C\u6B21\u53D1\u9001\u3002" : `\u4EC5\u9884\u89C8 \xB7 ${restriction}\uFF0C\u672A\u53D1\u9001\u8D44\u6599\u3002`;
        allow.disabled = !configured;
        allow.onchange();
      } catch (e) {
        if (active()) status.textContent = e.message;
      }
    }
    view2.onclose = () => {
      invalidate();
      output.replaceChildren();
      question.value = "";
      configured = false;
    };
    window.ColorLensTutor = { open() {
      if (!window.ColorLensLesson.active || view2.open || running) return;
      invalidate();
      sessionId = "lesson-" + readLesson().session;
      revision = 0;
      status.textContent = "\u53EA\u53D1\u9001\u672C\u6B65\u9884\u89C8\uFF0C\u4E0D\u5305\u542B\u7167\u7247\u3001\u7B14\u8BB0\u6216\u771F\u5B9E\u5B9E\u9A8C\u3002";
      get("#lesson-ai-quota").textContent = "";
      view2.showModal();
      quota();
    }, close() {
      if (view2.open) view2.close();
    } };
  }

  // node_modules/lucide/dist/esm/defaultAttributes.js
  var defaultAttributes = {
    xmlns: "http://www.w3.org/2000/svg",
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
    "stroke-linejoin": "round"
  };

  // node_modules/lucide/dist/esm/createElement.js
  var createSVGElement = ([tag3, attrs, children]) => {
    const element11 = document.createElementNS("http://www.w3.org/2000/svg", tag3);
    Object.keys(attrs).forEach((name) => {
      element11.setAttribute(name, String(attrs[name]));
    });
    if (children?.length) {
      children.forEach((child) => {
        const childElement = createSVGElement(child);
        element11.appendChild(childElement);
      });
    }
    return element11;
  };
  var createElement = (iconNode, customAttrs = {}) => {
    const tag3 = "svg";
    const attrs = {
      ...defaultAttributes,
      ...customAttrs
    };
    return createSVGElement([tag3, attrs, iconNode]);
  };

  // node_modules/lucide/dist/esm/icons/columns-2.js
  var Columns2 = [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
    ["path", { d: "M12 3v18" }]
  ];

  // node_modules/lucide/dist/esm/icons/expand.js
  var Expand = [
    ["path", { d: "m15 15 6 6" }],
    ["path", { d: "m15 9 6-6" }],
    ["path", { d: "M21 16v5h-5" }],
    ["path", { d: "M21 8V3h-5" }],
    ["path", { d: "M3 16v5h5" }],
    ["path", { d: "m3 21 6-6" }],
    ["path", { d: "M3 8V3h5" }],
    ["path", { d: "M9 9 3 3" }]
  ];

  // node_modules/lucide/dist/esm/icons/focus.js
  var Focus = [
    ["circle", { cx: "12", cy: "12", r: "3" }],
    ["path", { d: "M3 7V5a2 2 0 0 1 2-2h2" }],
    ["path", { d: "M17 3h2a2 2 0 0 1 2 2v2" }],
    ["path", { d: "M21 17v2a2 2 0 0 1-2 2h-2" }],
    ["path", { d: "M7 21H5a2 2 0 0 1-2-2v-2" }]
  ];

  // node_modules/lucide/dist/esm/icons/hand.js
  var Hand = [
    ["path", { d: "M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" }],
    ["path", { d: "M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" }],
    ["path", { d: "M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" }],
    [
      "path",
      {
        d: "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"
      }
    ]
  ];

  // node_modules/lucide/dist/esm/icons/image.js
  var Image2 = [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2" }],
    ["circle", { cx: "9", cy: "9", r: "2" }],
    ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" }]
  ];

  // node_modules/lucide/dist/esm/icons/ratio.js
  var Ratio = [
    ["rect", { width: "12", height: "20", x: "6", y: "2", rx: "2" }],
    ["rect", { width: "20", height: "12", x: "2", y: "6", rx: "2" }]
  ];

  // node_modules/lucide/dist/esm/icons/redo-2.js
  var Redo2 = [
    ["path", { d: "m15 14 5-5-5-5" }],
    ["path", { d: "M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" }]
  ];

  // node_modules/lucide/dist/esm/icons/sliders-horizontal.js
  var SlidersHorizontal = [
    ["path", { d: "M10 5H3" }],
    ["path", { d: "M12 19H3" }],
    ["path", { d: "M14 3v4" }],
    ["path", { d: "M16 17v4" }],
    ["path", { d: "M21 12h-9" }],
    ["path", { d: "M21 19h-5" }],
    ["path", { d: "M21 5h-7" }],
    ["path", { d: "M8 10v4" }],
    ["path", { d: "M8 12H3" }]
  ];

  // node_modules/lucide/dist/esm/icons/undo-2.js
  var Undo2 = [
    ["path", { d: "M9 14 4 9l5-5" }],
    ["path", { d: "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" }]
  ];

  // node_modules/lucide/dist/esm/icons/zoom-in.js
  var ZoomIn = [
    ["circle", { cx: "11", cy: "11", r: "8" }],
    ["line", { x1: "21", x2: "16.65", y1: "21", y2: "16.65" }],
    ["line", { x1: "11", x2: "11", y1: "8", y2: "14" }],
    ["line", { x1: "8", x2: "14", y1: "11", y2: "11" }]
  ];

  // node_modules/lucide/dist/esm/icons/zoom-out.js
  var ZoomOut = [
    ["circle", { cx: "11", cy: "11", r: "8" }],
    ["line", { x1: "21", x2: "16.65", y1: "21", y2: "16.65" }],
    ["line", { x1: "8", x2: "14", y1: "11", y2: "11" }]
  ];

  // web/live-guidance.mjs
  var guideCommands = ["repeat", "advance", "pause", "resume"];
  var recordingId = (value) => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
  function videoPosition(value) {
    return value && recordingId(value.id) && Number.isFinite(value.seconds) && value.seconds >= 0 && value.seconds <= 7200 ? { id: value.id, seconds: Math.round(value.seconds * 10) / 10 } : null;
  }
  function auditProtocol(raw, protocol) {
    if (!Array.isArray(protocol.steps) || !protocol.steps.length) return ["\u8BF7\u81F3\u5C11\u586B\u5199\u4E00\u4E2A\u6B65\u9AA4\u3002"];
    const declared = raw.trimStart().startsWith("{") ? protocol.steps.map((step) => step?.number ?? null) : raw.split(/\r?\n/).filter((line) => line.trim()).map((line) => Number(line.match(/^\s*(\d+)[.)、]/)?.[1]) || null);
    const issues = [], titles = /* @__PURE__ */ new Map();
    for (const [index, step] of protocol.steps.entries()) {
      const number3 = index + 1;
      if (!step || typeof step !== "object") {
        issues.push(`\u7B2C ${number3} \u6B65\u683C\u5F0F\u65E0\u6548\u3002`);
        continue;
      }
      if (declared[index] !== null && declared[index] !== number3) issues.push(`\u7B2C ${number3} \u884C\u6807\u4E3A\u7B2C ${declared[index]} \u6B65\uFF0C\u8BF7\u6838\u5BF9\u662F\u5426\u8DF3\u53F7\u3001\u91CD\u590D\u6216\u987A\u5E8F\u98A0\u5012\u3002`);
      const title = String(step.title || "").trim();
      if (titles.has(title)) issues.push(`\u7B2C ${number3} \u6B65\u6807\u9898\u4E0E\u7B2C ${titles.get(title)} \u6B65\u76F8\u540C\uFF0C\u8BF7\u533A\u5206\u3002`);
      titles.set(title, number3);
      if (!String(step.instruction || "").trim()) issues.push(`\u7B2C ${number3} \u6B65\u9700\u8981\u64CD\u4F5C\u8BF4\u660E\u3002`);
      if (!String(step.evidence || "").trim()) issues.push(`\u7B2C ${number3} \u6B65\u7F3A\u5C11\u53EF\u6838\u5BF9\u7684\u5B8C\u6210\u6761\u4EF6\u3002`);
      for (const match of String(step.instruction || "").matchAll(/完成第\s*(\d+)\s*步后/g)) {
        if (Number(match[1]) >= number3 || Number(match[1]) < 1) issues.push(`\u7B2C ${number3} \u6B65\u5F15\u7528\u4E86\u5C1A\u672A\u5B8C\u6210\u6216\u4E0D\u5B58\u5728\u7684\u7B2C ${match[1]} \u6B65\u3002`);
      }
      if (step.timer_seconds !== void 0 && (!Number.isInteger(step.timer_seconds) || step.timer_seconds < 0 || step.timer_seconds > 86400)) issues.push(`\u7B2C ${number3} \u6B65\u7684\u8BA1\u65F6\u5E94\u4E3A 0\u201386400 \u7684\u6574\u6570\u79D2\u3002`);
    }
    return issues;
  }
  function stepElapsed(stepStartedAt, accumulated, now2 = Date.now()) {
    const start = Date.parse(stepStartedAt);
    return (accumulated || 0) + (Number.isFinite(start) ? Math.max(0, now2 - start) : 0);
  }

  // web/capture-bridge.mjs
  var captureProtocol = "colorlens-capture-v1";
  function captureNonce() {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) => value.toString(16).padStart(2, "0")).join("");
  }
  function captureOrigin(value) {
    const url = new URL(value);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("\u672C\u673A\u52A9\u624B\u5730\u5740\u5FC5\u987B\u662F\u5E26\u7AEF\u53E3\u7684 127.0.0.1 \u56DE\u73AF\u5730\u5740\u3002");
    return url.origin;
  }
  function captureArchivePart(filename) {
    if (typeof filename !== "string") return null;
    const found = filename.match(/^镜析-免手动-([a-f0-9-]{36})(?:-part-(\d{2})-of-(\d{2}))?\.zip$/);
    if (!found) return null;
    const number3 = Number(found[2] || 1), total = Number(found[3] || 1);
    if (number3 < 1 || number3 > total || total > 99 || found[2] && total < 2) return null;
    return { recordId: found[1], number: number3, total };
  }
  function captureMessage(event, session) {
    if (!session?.source || event.source !== session.source || event.origin !== session.origin || Date.now() >= session.expiresAt) return null;
    const message = event.data;
    if (!message || typeof message !== "object" || message.protocol !== captureProtocol || message.nonce !== session.nonce) return null;
    if (["ready", "closed", "guide-open"].includes(message.type)) return Object.keys(message).every((key2) => ["protocol", "nonce", "type"].includes(key2)) ? message : null;
    if (message.type === "recover") return /^[a-f0-9]{32}$/.test(message.requestId || "") && Object.keys(message).every((key2) => ["protocol", "nonce", "type", "requestId"].includes(key2)) ? message : null;
    if (message.type === "connection-status") return ["ready", "choose-network", "starting", "waiting", "live", "error", "disconnected"].includes(message.phase) && Object.keys(message).every((key2) => ["protocol", "nonce", "type", "phase"].includes(key2)) ? message : null;
    if (message.type === "phone-status") return ["unpaired", "waiting", "online"].includes(message.phase) && Object.keys(message).every((key2) => ["protocol", "nonce", "type", "phase"].includes(key2)) ? message : null;
    if (message.type === "guide-command") return guideCommands.includes(message.command) && Object.keys(message).every((key2) => ["protocol", "nonce", "type", "command", "video"].includes(key2)) && (!message.video || videoPosition(message.video)) ? message : null;
    if (message.type === "guide-live-status") return typeof message.online === "boolean" && (message.dark === void 0 || typeof message.dark === "boolean") && Object.keys(message).every((key2) => ["protocol", "nonce", "type", "online", "video", "dark"].includes(key2)) && (!message.video || videoPosition(message.video)) ? message : null;
    if (["observation-unavailable", "preview-unavailable"].includes(message.type)) return Object.keys(message).every((key2) => ["protocol", "nonce", "type", "requestId", "reason"].includes(key2)) && /^[a-f0-9]{32}$/.test(message.requestId || "") && typeof message.reason === "string" && message.reason.length <= 300 ? message : null;
    if (!["frame", "transcript", "observation", "archive", "preview-frame"].includes(message.type) || typeof message.id !== "string" || !/^[a-f0-9-]{36}$/.test(message.id) || session.seen.has(message.id) || typeof message.capturedAt !== "string" || Math.abs(Date.now() - Date.parse(message.capturedAt)) > 5 * 60 * 1e3 || !Number.isFinite(Date.parse(message.capturedAt))) return null;
    if (message.captureId !== void 0 && (typeof message.captureId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(message.captureId))) return null;
    if (message.recordedAt !== void 0 && (typeof message.recordedAt !== "string" || message.recordedAt.length > 40 || !Number.isFinite(Date.parse(message.recordedAt)) || Date.parse(message.recordedAt) > Date.parse(message.capturedAt) + 5e3)) return null;
    if (["frame", "observation", "preview-frame"].includes(message.type)) {
      const extra = message.type === "observation" ? ["requestId", "video"] : message.type === "preview-frame" ? ["requestId"] : ["captureId", "recordedAt"];
      if (Object.keys(message).some((key2) => !["protocol", "nonce", "type", "id", "capturedAt", "source", "image", "width", "height", ...extra].includes(key2))) return null;
      if (message.video && !videoPosition(message.video)) return null;
      if (message.type !== "frame" && (!/^[a-f0-9]{32}$/.test(message.requestId || "") || message.image?.byteLength > 512 * 1024 || message.width > 1280 || message.height > 1280)) return null;
      if (!(message.image instanceof ArrayBuffer) || message.image.byteLength < 6 || message.image.byteLength > 8 * 1048576 || ![message.width, message.height].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 4096)) return null;
      const bytes = new Uint8Array(message.image);
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return null;
    } else if (message.type === "archive") {
      if (Object.keys(message).some((key2) => !["protocol", "nonce", "type", "id", "capturedAt", "source", "archive", "filename", "sha256"].includes(key2)) || !(message.archive instanceof ArrayBuffer) || message.archive.byteLength < 22 || message.archive.byteLength > 20 * 1048576 || !captureArchivePart(message.filename) || !/^[a-f0-9]{64}$/.test(message.sha256 || "")) return null;
      const bytes = new Uint8Array(message.archive);
      if (bytes[0] !== 80 || bytes[1] !== 75 || !(bytes[2] === 3 && bytes[3] === 4 || bytes[2] === 5 && bytes[3] === 6)) return null;
    } else if (Object.keys(message).some((key2) => !["protocol", "nonce", "type", "id", "captureId", "capturedAt", "recordedAt", "source", "text"].includes(key2)) || typeof message.text !== "string" || !message.text.trim() || message.text.length > 12e3) return null;
    if (typeof message.source !== "string" || message.source.length > 100 || /[\x00-\x1f]/.test(message.source)) return null;
    if (message.type !== "preview-frame") session.seen.add(message.id);
    return message;
  }

  // web/guidance.mjs
  var operationId = () => crypto.randomUUID().replaceAll("-", "");
  var demo = { title: "SIMULATED \xB7 \u53EF\u89C1\u6807\u8BB0\u4E0E\u8BB0\u5F55\u7EC3\u4E60", source: "\u955C\u6790\u81EA\u7F16\u6A21\u62DF\u6559\u5B66\u6D41\u7A0B\uFF0C\u4E0D\u662F\u771F\u5B9E\u751F\u7269\u5B9E\u9A8C SOP", steps: [{ title: "\u6838\u5BF9\u53EF\u89C1\u6A21\u62DF\u6807\u8BB0", instruction: "\u8BA9\u6A21\u62DF\u6807\u8BB0\u8FDB\u5165\u753B\u9762\uFF0C\u4EBA\u5DE5\u6838\u5BF9\u662F\u5426\u6E05\u6670\u53EF\u8BFB\u3002", evidence: "\u753B\u9762\u4E2D\u53EF\u89C1\u4E14\u53EF\u8BFB\u7684\u6A21\u62DF\u6807\u8BB0", watch_for: "\u770B\u4E0D\u6E05\u65F6\u56DE\u7B54\u65E0\u6CD5\u5224\u65AD\uFF0C\u4E0D\u731C\u6D4B\u7F16\u53F7\u3002" }, { title: "\u8BB0\u5F55\u6A21\u62DF\u753B\u9762", instruction: "\u4FDD\u7559\u9700\u8981\u7684\u753B\u9762\uFF0C\u6838\u5BF9\u540E\u5199\u5165\u8BB0\u5F55\u3002", evidence: "\u753B\u9762\u4E2D\u76F4\u63A5\u53EF\u89C1\u7684\u5BF9\u8C61\u548C\u6807\u8BB0", watch_for: "\u6CA1\u6709\u770B\u5230\u52A8\u4F5C\u4E0D\u4EE3\u8868\u52A8\u4F5C\u6CA1\u6709\u53D1\u751F\u3002", timer_seconds: 30 }, { title: "\u4EBA\u5DE5\u590D\u6838\u5E76\u7ED3\u675F", instruction: "\u68C0\u67E5\u8BB0\u5F55\u3001\u5F85\u4FDD\u5B58\u622A\u56FE\u548C AI \u4E0D\u786E\u5B9A\u6027\uFF0C\u518D\u4EBA\u5DE5\u7ED3\u675F\u672C\u6B21\u7EC3\u4E60\u3002", evidence: "\u7531\u64CD\u4F5C\u8005\u4EBA\u5DE5\u6838\u5BF9", watch_for: "\u4E0D\u6839\u636E\u6A21\u62DF\u753B\u9762\u5224\u65AD\u771F\u5B9E\u5B9E\u9A8C\u6210\u529F\u3002" }] };
  var uuidFromHex = (value) => `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
  function mountGuidance({ root, getEntryId, getCapture, queue }) {
    const section = document.createElement("section");
    section.id = "guidance-panel";
    section.className = "guidance-panel panel";
    section.innerHTML = `<div class="dialog-header"><div><div class="eyebrow">SOP / VISIBLE EVIDENCE / HUMAN CONFIRMATION</div><h2>\u5B9E\u9A8C\u64CD\u4F5C\u6307\u5BFC</h2></div><button id="guidance-refresh" class="button secondary" data-optic="sync">\u5237\u65B0\u6307\u5BFC\u8BB0\u5F55</button></div><p>\u6309 SOP \u8DDF\u8E2A\u6B65\u9AA4\uFF0C\u7528\u6388\u6743\u540E\u7684\u5468\u671F\u622A\u5E27\u63D0\u51FA\u53EF\u89C1\u89C2\u5BDF\u548C\u7591\u4F3C\u504F\u5DEE\u3002\u4E0D\u662F\u9010\u5E27\u8BC6\u522B\uFF0C\u4E0D\u81EA\u52A8\u63A8\u8FDB\u3001\u4E0D\u63A7\u5236\u4EEA\u5668\u3002</p><div class="guidance-layout"><div><label>\u672C\u5B9E\u9A8C\u7684\u6307\u5BFC\u4F1A\u8BDD<select id="guidance-runs"><option value="">\u5C1A\u672A\u8BFB\u53D6</option></select></label><details id="guidance-create-panel"><summary>\u521B\u5EFA / \u5BFC\u5165 SOP \u6307\u5BFC</summary><div class="cloud-actions"><button id="guidance-demo" class="button secondary">\u586B\u5165\u6A21\u62DF\u6559\u5B66\u6D41\u7A0B</button><button id="guidance-from-note" class="button secondary" data-optic="import">\u4ECE\u672C\u5B9E\u9A8C\u6B65\u9AA4\u5BFC\u5165</button><button id="guidance-import" class="button secondary" data-optic="import">\u5BFC\u5165 TXT / MD / JSON</button></div><input id="guidance-file" type="file" accept=".txt,.md,.json" hidden><label>\u65B9\u6848\u6807\u9898<input id="guidance-title" maxlength="160"></label><label>\u6765\u6E90 / \u8BF4\u660E<input id="guidance-source" maxlength="400" placeholder="\u5382\u5BB6\u8BF4\u660E\u4E66\u3001\u5BA1\u6838\u7248\u672C\u6216\u81EA\u7F16\u6765\u6E90\uFF1B\u586B\u5199\u4E0D\u4EE3\u8868\u7CFB\u7EDF\u5DF2\u9A8C\u8BC1"></label><label>\u6B65\u9AA4\uFF08\u6BCF\u884C\u4E00\u6B65\uFF1B\u4E5F\u652F\u6301\u5B8C\u6574 JSON\uFF09<textarea id="guidance-protocol" rows="9" maxlength="24000" placeholder="1. \u7B2C\u4E00\u6B65
2. \u7B2C\u4E8C\u6B65"></textarea></label><label class="cloud-consent"><input type="checkbox" id="guidance-reviewed">\u6211\u5DF2\u6838\u5BF9\u65B9\u6848\u6765\u6E90\u3001\u9002\u7528\u6027\u3001\u6B65\u9AA4\u548C\u5B89\u5168\u8981\u6C42\uFF1BAI \u4E0D\u5BA1\u6838 SOP \u7684\u53EF\u9760\u6027\u3002</label><button id="guidance-create" class="button secondary" data-optic="create">\u521B\u5EFA\u72EC\u7ACB\u6307\u5BFC\u4F1A\u8BDD</button></details><p id="guidance-state" class="cloud-status" role="status"></p><ol id="guidance-step-list"></ol><div class="guidance-current"><h3 id="guidance-step-title">\u8BF7\u9009\u62E9\u6216\u521B\u5EFA\u4F1A\u8BDD</h3><p id="guidance-step-instruction"></p><p id="guidance-step-evidence"></p><p id="guidance-step-watch" class="cloud-warning"></p><p id="guidance-timer" role="timer"></p></div><div class="cloud-actions"><button id="guidance-start" class="button primary" disabled data-optic="play">\u5F00\u59CB\u6307\u5BFC</button><button id="guidance-pause" class="button secondary" disabled>\u6682\u505C\u6307\u5BFC</button><button id="guidance-resume" class="button secondary" disabled data-optic="play">\u7EE7\u7EED\u6307\u5BFC</button><button id="guidance-previous" class="button secondary" disabled data-optic="back">\u4E0A\u4E00\u6B65</button><button id="guidance-next" class="button primary" disabled data-optic="next">\u4EBA\u5DE5\u786E\u8BA4\u5B8C\u6210\u672C\u6B65 \u2192 \u4E0B\u4E00\u6B65</button><button id="guidance-skip" class="button secondary" disabled>\u8BF4\u660E\u539F\u56E0\u5E76\u8DF3\u8FC7</button><button id="guidance-read" class="button secondary" disabled>\u672C\u673A\u6717\u8BFB\u5F53\u524D\u6B65\u9AA4</button></div></div><div><h3>\u660E\u786E\u6388\u6743\u540E\u89C2\u5BDF\u753B\u9762</h3><p id="guidance-quota" class="cloud-status"></p><p>\u53EA\u53D1\u9001\u5F53\u524D\u6B65\u9AA4\u3001\u65B9\u6848\u6807\u9898/\u6765\u6E90\u548C\u5F53\u524D\u622A\u5E27\uFF1B\u4E0D\u53D1\u9001\u5176\u4ED6\u5B9E\u9A8C\u3001\u5B8C\u6574\u7B14\u8BB0\u3001\u97F3\u9891\u6216\u6301\u7EED\u89C6\u9891\u3002\u622A\u56FE\u9ED8\u8BA4\u4E0D\u7559\u5B58\uFF0C\u89C2\u5BDF\u65E5\u5FD7\u4FDD\u7559\u3002</p><label class="cloud-consent"><input type="checkbox" id="guidance-image-consent">\u6211\u540C\u610F\u5C06\u672C\u6B21\u91C7\u96C6\u7A97\u53E3\u9009\u5B9A\u8BBE\u5907\u7684\u622A\u5E27\u53D1\u9001\u7ED9 DeepSeek\uFF0C\u5DF2\u53D6\u5F97\u5728\u573A\u4EBA\u5458\u6388\u6743\u3002</label><label class="cloud-consent"><input type="checkbox" id="guidance-sop-consent">\u6211\u540C\u610F\u53D1\u9001\u5F53\u524D SOP \u6B65\u9AA4\u53CA\u65B9\u6848\u6807\u9898\u3001\u6765\u6E90\u3002</label><label class="cloud-consent"><input type="checkbox" id="guidance-cost-consent">\u6211\u786E\u8BA4\u53EF\u80FD\u4EA7\u751F\u63A5\u53E3\u8D39\u7528\uFF1B\u542B\u5931\u8D25\u5C1D\u8BD5\uFF0C\u8FBE\u5230\u672C\u6B21\u6B21\u6570\u6216\u65E5\u9650\u989D\u5373\u505C\u6B62\u3002</label><div class="cloud-actions"><label>\u6700\u4F4E\u89C2\u5BDF\u95F4\u9694<select id="guidance-interval"><option value="15">15 \u79D2</option><option value="30" selected>30 \u79D2</option><option value="60">60 \u79D2</option></select></label><label>\u672C\u6B21\u6700\u591A\u8BF7\u6C42<select id="guidance-maximum"><option value="1">1 \u6B21</option><option value="3" selected>3 \u6B21</option><option value="5">5 \u6B21</option></select></label></div><label class="cloud-consent"><input type="checkbox" id="guidance-speak-alerts">\u7528\u53EF\u7528\u7684\u672C\u673A\u4E2D\u6587\u8BED\u97F3\u6717\u8BFB\u7591\u4F3C\u504F\u5DEE\u63D0\u9192</label><div class="cloud-actions"><button id="guidance-once" class="button secondary" disabled data-optic="camera">\u4EC5\u89C2\u5BDF\u5F53\u524D\u4E00\u5E27</button><button id="guidance-watch" class="button primary" disabled data-optic="play">\u5F00\u59CB\u5468\u671F\u89C2\u5BDF</button><button id="guidance-stop" class="button secondary" disabled>\u505C\u6B62 AI \u89C2\u5BDF</button></div><p id="guidance-monitor-status" class="cloud-status" role="status" aria-live="polite">\u89C2\u5BDF\u9ED8\u8BA4\u5173\u95ED\uFF1B\u6253\u5F00\u9875\u9762\u4E0D\u4F1A\u8C03\u7528 AI\u3002</p><p class="cloud-warning">\u4E0D\u786E\u5B9A\u6216\u6CA1\u770B\u5230 \u2260 \u6CA1\u6267\u884C\u3002\u7591\u4F3C\u95EE\u9898\u9700\u4EBA\u5DE5\u6838\u5BF9\uFF1B\u770B\u4E0D\u6E05\u7684\u6570\u5B57\u4E0D\u8865\u5168\uFF0C\u7167\u7247\u4E0D\u80FD\u66FF\u4EE3 OD / \u6D53\u5EA6\u6D4B\u91CF\u3002\u505C\u6B62\u540E\uFF0C\u5728\u9014\u8BF7\u6C42\u4ECD\u53EF\u80FD\u8BA1\u8D39\uFF0C\u4F46\u4E0D\u4F1A\u63A8\u8FDB\u6B65\u9AA4\u3002</p></div></div><div class="cloud-actions"><h3>\u89C2\u5BDF\u4E0E\u4EBA\u5DE5\u6838\u5BF9\u8BB0\u5F55</h3><button id="guidance-export" class="button secondary" disabled data-optic="export">\u5BFC\u51FA\u672C\u4F1A\u8BDD JSON</button><button id="guidance-report" class="button secondary" disabled data-optic="import">\u6458\u8981\u4F20\u5165\u5F85\u4FDD\u5B58\u533A</button></div><div id="guidance-events" class="guidance-events"></div><p id="guidance-status" role="status" aria-live="polite"></p>`;
    root.append(section);
    const element11 = (id) => section.querySelector("#" + id), notify2 = (message) => {
      element11("guidance-status").textContent = message;
    };
    element11("guidance-create").insertAdjacentHTML("beforebegin", '<div class="cloud-actions"><button id="guidance-check" class="button secondary" type="button" data-optic="graph">\u9884\u68C0\u534F\u8BAE</button></div><div id="guidance-preflight" role="status"></div>');
    element11("guidance-step-instruction").insertAdjacentHTML("afterend", '<p id="guidance-next-preview"></p><p id="guidance-live-feedback" role="status"></p>');
    element11("guidance-read").insertAdjacentHTML("afterend", '<label class="cloud-consent"><input id="guidance-voice" type="checkbox" checked>\u64AD\u62A5\u6B65\u9AA4\u3001\u8BA1\u65F6\u548C\u76F4\u64AD\u63D0\u793A</label>');
    element11("guidance-create-panel").querySelector("summary").textContent = "\u5BFC\u5165\u6D41\u7A0B\u5E76\u9884\u68C0";
    element11("guidance-protocol").placeholder = "\u6BCF\u884C\u4E00\u6B65\uFF1A\u64CD\u4F5C | \u5B8C\u6210\u6761\u4EF6 | \u63D0\u9192\u79D2\u6570\uFF08\u9009\u586B\uFF09\n1. \u6838\u5BF9\u7F16\u53F7 A | A \u6E05\u6670\u53EF\u89C1 | 30";
    section.querySelector(".dialog-header h2").textContent = "\u76F4\u64AD\u5B9E\u9A8C\u6307\u5BFC";
    element11("guidance-watch").textContent = "\u5F00\u59CB\u76F4\u64AD\u89C2\u5BDF";
    element11("guidance-start").textContent = "\u5F00\u59CB\u6B65\u9AA4\u63D0\u9192";
    element11("guidance-once").textContent = "\u89C2\u5BDF\u4E00\u5F20\u753B\u9762";
    element11("guidance-speak-alerts").checked = true;
    element11("guidance-monitor-status").textContent = "\u8BF7\u6253\u5F00\u65E0\u7EBF\u5DE5\u4F5C\u53F0\u5E76\u542F\u52A8\u76F4\u64AD\u3002\u5F00\u59CB\u89C2\u5BDF\u524D\u53EF\u786E\u8BA4\u672C\u8F6E\u53D1\u9001\u8303\u56F4\u3002";
    element11("guidance-step-list").insertAdjacentHTML("beforebegin", '<p class="cloud-status">\u514D\u624B\u52A8\u64CD\u4F5C\u9700\u5728\u65E0\u7EBF\u5DE5\u4F5C\u53F0\u5F00\u542F\u53E3\u4EE4\u76D1\u542C\u3002\u53EF\u4EE5\u8BF4\u300C\u5B9E\u9A8C\u52A9\u624B\uFF0C\u91CD\u590D\u8FD9\u4E00\u6B65\u300D\u300C\u5B9E\u9A8C\u52A9\u624B\uFF0C\u786E\u8BA4\u5B8C\u6210\u300D\u6216\u300C\u5B9E\u9A8C\u52A9\u624B\uFF0C\u6682\u505C\u63D0\u9192\u300D\u3002</p>');
    section.querySelector(".dialog-header + p").textContent = "\u5B9E\u9A8C\u524D\u6838\u5BF9\u6D41\u7A0B\uFF0C\u76F4\u64AD\u65F6\u6309\u6B65\u9AA4\u542C\u63D0\u793A\u3002\u53EF\u53E6\u5916\u5F00\u542F AI \u753B\u9762\u6838\u5BF9\uFF0C\u9047\u5230\u7591\u4F3C\u504F\u5DEE\u65F6\u4F1A\u63D0\u793A\u4F9D\u636E\u3002";
    section.querySelector(".guidance-layout > div:nth-child(2) > p:nth-of-type(2)").textContent = "\u6BCF\u8F6E\u53EA\u53D1\u9001\u5F53\u524D\u6B65\u9AA4\u3001\u65B9\u6848\u6807\u9898\u3001\u6765\u6E90\u548C\u4E00\u5230\u4E24\u5F20\u622A\u5E27\u3002";
    let entryId = null, run = null, runs = [], generation = 0, watching = false, watchGeneration = 0, pending = null, controller = null, timer = null, selectionSerial = 0, createId = operationId(), busy = false, configured = false;
    let recentVideo = null, liveOnline = null, viewDark = false, alert2 = "", timeoutNotice = null, lastScene = null, oneFrame = false, lastSpokenAlert = "";
    const frames = /* @__PURE__ */ new Map();
    const safe3 = (operation) => Promise.resolve().then(operation).catch((error) => notify2(error.message));
    const authorised = () => ["image", "sop", "cost"].every((key2) => element11("guidance-" + key2 + "-consent").checked);
    const resetConsent = () => {
      for (const key2 of ["image", "sop", "cost"]) element11("guidance-" + key2 + "-consent").checked = false;
    };
    const activeCapture = () => {
      const capture = getCapture();
      return capture && capture.entryId === entryId && !capture.source.closed && capture.expiresAt > Date.now() ? capture : null;
    };
    function signalCapture(type, extra = {}) {
      const capture = activeCapture();
      if (capture) capture.source.postMessage({ protocol: captureProtocol, nonce: capture.nonce, type, ...extra }, capture.origin);
    }
    function display() {
      const step = run?.protocol.steps[run.step_index], next = run?.protocol.steps[run.step_index + 1];
      const visible = step && run.status !== "draft" && location.hash.startsWith("#glasses");
      const title = run?.status === "finished" ? "\u5DF2\u5B8C\u6210\u76F4\u64AD\u6307\u5BFC" : step ? `\u7B2C ${run.step_index + 1} \u6B65 \xB7 ${step.title}` : "";
      element11("guidance-next-preview").textContent = next && run.status !== "finished" ? "\u4E0B\u4E00\u6B65 \xB7 " + next.title : "";
      const feedback = viewDark && run?.status === "running" ? "\u753B\u9762\u8FC7\u6697\uFF0C\u53EF\u80FD\u88AB\u906E\u6321\u3002\u8BF7\u68C0\u67E5\u955C\u5934\u6216\u8C03\u6574\u89C6\u89D2\u3002" : alert2;
      if (element11("guidance-live-feedback").textContent !== feedback) element11("guidance-live-feedback").textContent = feedback;
      signalCapture("guide-display", { details: visible ? { status: run.status, title, instruction: run.status === "finished" ? "" : step.instruction, next: run.status === "finished" ? "" : next?.title || "", alert: feedback } : null });
    }
    function announceStep() {
      if (!run || !element11("guidance-voice").checked) return;
      const step = run.protocol.steps[run.step_index];
      if (run.status === "finished") speak("\u672C\u6B21\u6307\u5BFC\u5DF2\u7ED3\u675F\u3002");
      else speak("\u7B2C " + (run.step_index + 1) + " \u6B65\uFF0C" + step.title + "\u3002" + step.instruction);
    }
    function speak(message) {
      const voice = window.speechSynthesis?.getVoices().find((voice2) => voice2.localService && /^zh/i.test(voice2.lang));
      if (!voice) {
        notify2("\u5F53\u524D\u6D4F\u89C8\u5668\u6CA1\u6709\u53EF\u7528\u7684\u672C\u673A\u4E2D\u6587\u8BED\u97F3\uFF0C\u5DF2\u4FDD\u7559\u6587\u5B57\u63D0\u793A\uFF0C\u4E0D\u6539\u7528\u4E91\u7AEF\u8BED\u97F3\u3002");
        return;
      }
      const utterance = new SpeechSynthesisUtterance(message.slice(0, 400));
      utterance.voice = voice;
      utterance.lang = voice.lang;
      window.speechSynthesis.speak(utterance);
    }
    function availability() {
      element11("guidance-watch").disabled = busy || watching || run?.status !== "running" || !activeCapture() || liveOnline === false || !configured || !authorised();
      element11("guidance-once").disabled = element11("guidance-watch").disabled;
      element11("guidance-stop").disabled = !watching && !run?.monitor.expires_at;
    }
    function render() {
      const running = run?.status === "running", step = run?.protocol.steps[run.step_index];
      element11("guidance-state").textContent = run ? `\u4F1A\u8BDD\uFF1A${run.protocol.title} \xB7 ${{ draft: "\u672A\u5F00\u59CB", running: "\u8FDB\u884C\u4E2D", paused: "\u5DF2\u6682\u505C", finished: "\u4EBA\u5DE5\u786E\u8BA4\u7ED3\u675F" }[run.status]} \xB7 \u7248\u672C ${run.revision} \xB7 ${run.simulated ? "\u6A21\u62DF\u6570\u636E" : "\u65B9\u6848\u7531\u7528\u6237\u63D0\u4F9B"}` : "\u5C1A\u65E0\u6307\u5BFC\u4F1A\u8BDD\u3002\u8BF7\u5148\u9009\u62E9\u76EE\u6807\u5B9E\u9A8C\uFF0C\u518D\u521B\u5EFA SOP\u3002";
      element11("guidance-step-list").replaceChildren(...(run?.protocol.steps || []).map((step2, index) => {
        const item = document.createElement("li");
        item.textContent = step2.title + (index === run.step_index ? " \u2190 \u5F53\u524D\u6B65\u9AA4" : "");
        item.className = index === run.step_index ? "guidance-active-step" : "";
        return item;
      }));
      element11("guidance-step-title").textContent = step ? `${run.step_index + 1}/${run.protocol.steps.length} \xB7 ${step.title}` : "\u8BF7\u9009\u62E9\u6216\u521B\u5EFA\u4F1A\u8BDD";
      element11("guidance-step-instruction").textContent = step?.instruction || "";
      element11("guidance-step-evidence").textContent = step?.evidence ? "\u62DF\u6838\u5BF9\u7684\u53EF\u89C1\u8BC1\u636E\uFF1A" + step.evidence : "";
      element11("guidance-step-watch").textContent = step?.watch_for || "";
      for (const [id, disabled] of Object.entries({ start: run?.status !== "draft", pause: !running, resume: run?.status !== "paused", previous: !running || run?.step_index === 0, next: !running, skip: !running, read: !step, export: !run, report: !run })) element11("guidance-" + id).disabled = busy || Boolean(disabled);
      element11("guidance-next").textContent = run && run.step_index === run.protocol.steps.length - 1 ? "\u4EBA\u5DE5\u786E\u8BA4\u5B8C\u6210\u5E76\u7ED3\u675F\u6307\u5BFC" : "\u4EBA\u5DE5\u786E\u8BA4\u5B8C\u6210\u672C\u6B65 \u2192 \u4E0B\u4E00\u6B65";
      availability();
      element11("guidance-runs").disabled = watching || busy;
      renderEvents();
      display();
      renderTimer();
    }
    function renderTimer() {
      const step = run?.protocol.steps[run.step_index];
      if (!step || !["running", "paused"].includes(run.status)) {
        element11("guidance-timer").textContent = "";
        return;
      }
      const legacyPause = run.status === "paused" && run.step_elapsed_ms === void 0;
      const seconds = Math.floor(stepElapsed(run.step_started_at, run.step_elapsed_ms, legacyPause ? Date.parse(run.updated_at) : Date.now()) / 1e3);
      element11("guidance-timer").textContent = step.timer_seconds ? `\u6B65\u9AA4\u8BA1\u65F6 ${seconds} / ${step.timer_seconds} \u79D2${run.status === "paused" ? " \xB7 \u6682\u505C" : ""}` : `\u672C\u6B65\u5DF2\u7528\u65F6 ${seconds} \u79D2`;
      const key2 = run.id + ":" + (run.step_visit || run.step_index);
      if (run.status === "running" && step.timer_seconds && seconds >= step.timer_seconds && timeoutNotice !== key2) {
        timeoutNotice = key2;
        const timerMessage = "\u672C\u6B65\u9AA4\u8BA1\u65F6\u5DF2\u5230\uFF0C\u8BF7\u6838\u5BF9\u5F53\u524D\u64CD\u4F5C\u3002";
        if (!alert2.startsWith("\u7591\u4F3C\u504F\u5DEE") && !alert2.startsWith("\u753B\u9762\u770B\u4E0D\u6E05")) {
          alert2 = timerMessage;
          display();
        }
        if (element11("guidance-voice").checked) speak(timerMessage);
        const id = run.id;
        void request("/api/guidance/action", { run_id: id, revision: run.revision, operation_id: operationId(), action: "timer", video: recentVideo }).then((result) => {
          if (run?.id !== id) return;
          const event = result.events.findLast((item) => item.kind === "timer" && item.data.visit === (run.step_visit || String(run.step_index)));
          if (event && !run.events.some((item) => item.id === event.id)) {
            run.events.push(event);
            renderEvents();
          }
        }).catch((error) => notify2(error.message));
      }
    }
    function renderEvents() {
      const target = element11("guidance-events");
      target.replaceChildren();
      for (const event of [...run?.events || []].reverse()) {
        const card = document.createElement("article");
        card.className = "guidance-event";
        const heading = document.createElement("h4");
        heading.textContent = event.kind === "vision" ? `\u753B\u9762\u89C2\u5BDF \xB7 ${{ complete: "\u5F85\u4EBA\u5DE5\u6838\u5BF9", stale: "\u5DF2\u8FC7\u671F\uFF0C\u4E0D\u7528\u4E8E\u5F53\u524D\u6B65\u9AA4", failed: "\u8BF7\u6C42\u5931\u8D25", pending: "\u8BF7\u6C42\u5904\u7406\u4E2D\uFF0C\u8BF7\u52FF\u91CD\u590D\u4ED8\u8D39" }[event.status] || event.status}` : event.kind === "review" ? "\u4EBA\u5DE5\u6838\u5BF9" : `\u4EBA\u5DE5\u64CD\u4F5C \xB7 ${event.data.action || event.kind}`;
        const meta = document.createElement("small");
        meta.textContent = new Date(event.created_at).toLocaleString("zh-CN") + " \xB7 " + event.id.slice(0, 10);
        card.append(heading, meta);
        if (event.data.result) {
          const summary = document.createElement("p");
          summary.textContent = event.data.result.observation;
          card.append(summary);
          for (const [key2, label] of [["visible_evidence", "\u53EF\u89C1\u8BC1\u636E"], ["uncertainties", "\u65E0\u6CD5\u5224\u65AD"], ["suspected_deviations", "\u7591\u4F3C\u504F\u5DEE"], ["questions", "\u5F85\u6838\u5BF9"]]) {
            if (!event.data.result[key2].length) continue;
            const paragraph = document.createElement("p");
            paragraph.textContent = label + "\uFF1A" + event.data.result[key2].join("\uFF1B");
            card.append(paragraph);
          }
          if (event.data.result.readings.length) {
            const paragraph = document.createElement("p");
            paragraph.textContent = "\u5C4F\u5E55\u5019\u9009\u8BFB\u6570\uFF08\u975E\u4EEA\u5668\u76F4\u8FDE\uFF0C\u9700\u4EBA\u5DE5\u6838\u5BF9\uFF09\uFF1A" + event.data.result.readings.map((item) => item.label + " " + item.value_text + " " + item.unit).join("\uFF1B");
            card.append(paragraph);
          }
          const actions2 = document.createElement("div");
          actions2.className = "cloud-actions";
          if (frames.has(event.id)) {
            const keep = document.createElement("button");
            keep.className = "button secondary";
            keep.textContent = "\u4FDD\u7559\u6B64\u622A\u56FE\u5230\u5F85\u4FDD\u5B58\u533A";
            keep.onclick = () => safe3(() => keepFrame(event));
            actions2.append(keep);
          }
          if (event.status === "complete") {
            for (const [decision, label] of [["accepted", "\u5DF2\u6838\u5BF9\uFF0C\u91C7\u7EB3\u89C2\u5BDF"], ["rejected", "\u4E0D\u91C7\u7EB3\uFF0C\u4FDD\u7559\u539F\u8BB0\u5F55"]]) {
              const button5 = document.createElement("button");
              button5.className = "button secondary";
              button5.textContent = label;
              button5.disabled = busy;
              button5.onclick = () => safe3(async () => {
                const response = await request("/api/guidance/action", { run_id: run.id, revision: run.revision, operation_id: operationId(), action: "review", observation_id: event.id, decision });
                run = response;
                render();
              });
              actions2.append(button5);
            }
          }
          card.append(actions2);
        } else {
          const paragraph = document.createElement("p");
          paragraph.textContent = event.data.error || event.data.note || event.data.reason || (event.kind === "review" ? event.data.decision : event.kind === "vision" ? "\u6B63\u5728\u5904\u7406\uFF1B\u4E0D\u8981\u6362\u7F16\u53F7\u91CD\u590D\u8C03\u7528\u3002" : "\u5DF2\u8BB0\u5F55\u64CD\u4F5C\u3002");
          card.append(paragraph);
        }
        const marker = videoPosition(event.data.video || event.data.input?.video);
        if (marker) {
          const jump = document.createElement("button");
          jump.type = "button";
          jump.className = "button secondary";
          jump.textContent = "\u56DE\u770B\u5F55\u50CF\u7EA6 " + Math.floor(marker.seconds / 60) + ":" + String(Math.floor(marker.seconds % 60)).padStart(2, "0");
          jump.onclick = () => {
            if (!activeCapture()) {
              notify2("\u8BF7\u5148\u4E3A\u540C\u4E00\u5B9E\u9A8C\u6253\u5F00\u672C\u673A\u5DE5\u4F5C\u53F0\uFF0C\u518D\u56DE\u770B\u3002");
              return;
            }
            signalCapture("guide-video-seek", { video: marker });
            activeCapture()?.source.focus();
          };
          card.append(jump);
        }
        target.append(card);
      }
    }
    async function keepFrame(event) {
      const frame = frames.get(event.id);
      if (!frame) throw new Error("\u6B64\u622A\u56FE\u672A\u7559\u5B58\u6216\u5DF2\u5237\u65B0\uFF0C\u8BF7\u91CD\u65B0\u91C7\u96C6\u3002");
      const bytes = new Uint8Array(frame.image.slice(0));
      await queue({ kind: "image", entryId: run.entry_id, id: uuidFromHex(event.id), source: "\u6307\u5BFC\u8BC1\u636E\u622A\u5E27 \xB7 AI \u89C2\u5BDF\u672A\u6838\u9A8C", capturedAt: frame.capturedAt, bytes, url: URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })), filename: "\u6307\u5BFC\u8BC1\u636E-" + event.id + ".jpg" });
      notify2("\u622A\u56FE\u5DF2\u8FDB\u5165\u5F85\u4FDD\u5B58\u533A\uFF0C\u5C1A\u672A\u5199\u5165\u6B63\u6587\uFF1B\u8BF7\u5728\u91C7\u96C6\u9875\u4E0A\u65B9\u786E\u8BA4\u4FDD\u5B58\u3002");
    }
    function cancelLocal(keepSpeech = false) {
      watching = false;
      watchGeneration++;
      clearTimeout(timer);
      controller?.abort();
      controller = null;
      if (pending) {
        pending.reject(new Error("\u753B\u9762\u89C2\u5BDF\u5DF2\u505C\u6B62\u3002"));
        pending = null;
      }
      if (!keepSpeech) window.speechSynthesis?.cancel();
    }
    async function stop(message = "AI \u89C2\u5BDF\u5DF2\u505C\u6B62\u3002", remote = true, keepSpeech = false) {
      const previous = run;
      cancelLocal(keepSpeech);
      resetConsent();
      element11("guidance-monitor-status").textContent = message;
      if (remote && previous?.monitor.expires_at) {
        try {
          const stopped = await request("/api/guidance/action", { run_id: previous.id, revision: previous.revision, operation_id: operationId(), action: "stop" });
          if (run?.id === previous.id && run.revision <= stopped.revision) run = stopped;
        } catch (error) {
          notify2("\u672C\u9875\u91C7\u6837\u5DF2\u505C\u6B62\u3002\u5728\u9014\u8BF7\u6C42\u53EF\u80FD\u5DF2\u8BA1\u8D39\u3002" + error.message);
        }
      }
      render();
    }
    async function load(preferred) {
      const serial = ++selectionSerial;
      if (!entryId) {
        runs = [];
        run = null;
        render();
        return;
      }
      const list = await request("/api/guidance/list", { entry_id: entryId });
      if (serial !== selectionSerial) return;
      runs = list.items;
      const selector = element11("guidance-runs");
      selector.replaceChildren(...runs.map((item) => new Option(item.protocol.title + " \xB7 " + item.status, item.id)));
      if (!runs.length) selector.add(new Option("\u6682\u65E0\u6307\u5BFC\u4F1A\u8BDD", ""));
      const selected = runs.find((item) => item.id === (preferred || run?.id)) || runs[0], loaded = selected ? await request("/api/guidance/get", { run_id: selected.id }) : null;
      if (serial !== selectionSerial) return;
      run = loaded;
      if (run) selector.value = run.id;
      await refreshQuota();
      render();
    }
    async function refreshQuota() {
      const quota = await request("/api/ai/status", {});
      configured = quota.configured && quota.supports_images !== false;
      const status = !quota.configured ? "\u5C1A\u672A\u914D\u7F6E\u5BC6\u94A5\u3002" : configured ? "" : "\u753B\u9762\u89C2\u5BDF\u9700\u914D\u7F6E\u89C6\u89C9\u6A21\u578B\u3002\u53EF\u7EE7\u7EED\u624B\u52A8\u6307\u5BFC\u3002";
      element11("guidance-quota").textContent = `${quota.model} \xB7 UTC \u4ECA\u65E5\u8D26\u53F7 ${quota.user_used}/${quota.user_limit} \u6B21\uFF0C\u5168\u7AD9 ${quota.global_used}/${quota.global_limit} \u6B21\u3002\u4E0E\u666E\u901A AI \u5206\u6790\u5171\u7528\u9650\u989D\u3002${status}`;
    }
    async function select(id) {
      if (entryId === id) {
        render();
        return;
      }
      await stop("\u76EE\u6807\u5B9E\u9A8C\u5207\u6362\uFF0C\u89C2\u5BDF\u5DF2\u505C\u6B62\u3002");
      entryId = id;
      generation++;
      run = null;
      recentVideo = null;
      liveOnline = null;
      alert2 = "";
      frames.clear();
      resetConsent();
      await load();
    }
    function parsedProtocol() {
      const raw = element11("guidance-protocol").value.trim(), title = element11("guidance-title").value, source = element11("guidance-source").value;
      if (raw.startsWith("{")) return { ...JSON.parse(raw), title, source };
      const steps = raw.split(/\r?\n/).map((line) => line.replace(/^\s*(?:\d+[.)、]|[-*])\s*/, "").trim()).filter(Boolean).map((line) => {
        const [instruction, evidence = "", seconds = ""] = line.split(/[|｜]/).map((part) => part.trim());
        return { title: instruction.slice(0, 160), instruction, evidence, timer_seconds: seconds ? Number(seconds) : 0 };
      });
      return { title, source, steps };
    }
    async function control(action, { spoken = false, video = recentVideo } = {}) {
      if (!run || busy) return;
      const previous = run;
      const extra = { video: videoPosition(video) };
      if (["advance", "previous", "skip"].includes(action)) {
        if (!spoken || action === "skip") {
          const titles = { advance: "\u5B8C\u6210\u5E76\u7EE7\u7EED", previous: "\u8FD4\u56DE\u4E0A\u4E00\u6B65", skip: "\u8DF3\u8FC7\u5F53\u524D\u6B65\u9AA4" };
          const descriptions = { advance: "\u786E\u8BA4\u540E\u5C06\u5F53\u524D\u6B65\u9AA4\u8BB0\u4E3A\u5DF2\u5B8C\u6210\u3002", previous: "\u786E\u8BA4\u540E\u8FD4\u56DE\u4E0A\u4E00\u6B65\u5E76\u8BB0\u5F55\u8FD9\u6B21\u53D8\u66F4\u3002", skip: "\u8BF7\u586B\u5199\u8DF3\u8FC7\u539F\u56E0\uFF0C\u81F3\u5C11\u4E24\u4E2A\u5B57\u3002" };
          const confirmation = await window.ColorLensConfirmAction(
            titles[action],
            descriptions[action],
            { collectReason: action === "skip", reasonLabel: "\u8DF3\u8FC7\u539F\u56E0", minimumReasonLength: 2 }
          );
          if (!confirmation || busy || run?.id !== previous.id || run.revision !== previous.revision || getEntryId() !== previous.entry_id) return;
          if (action === "skip") extra.reason = confirmation;
        }
        extra.confirmation = true;
      }
      const continueWatch = watching && !oneFrame && action === "advance" && Boolean(activeCapture());
      extra.continue_observation = continueWatch;
      busy = true;
      cancelLocal();
      render();
      try {
        const next = await request("/api/guidance/action", { run_id: previous.id, revision: previous.revision, operation_id: operationId(), action, ...extra });
        if (run?.id !== previous.id) return;
        run = next;
        alert2 = "";
        lastSpokenAlert = "";
        lastScene = null;
        if (continueWatch && run.monitor.expires_at > Date.now()) {
          watching = true;
          schedule(watchGeneration, run.monitor.interval_s * 1e3);
          element11("guidance-monitor-status").textContent = "\u5DF2\u786E\u8BA4\u5F53\u524D\u6B65\u9AA4\uFF0C\u76F4\u64AD\u89C2\u5BDF\u5C06\u5728\u4E0B\u4E00\u8F6E\u7EE7\u7EED\u3002";
        } else {
          resetConsent();
          if (action === "pause") element11("guidance-monitor-status").textContent = "\u63D0\u9192\u4E0E\u8BA1\u65F6\u5DF2\u6682\u505C\u3002\u5F55\u50CF\u53EF\u7EE7\u7EED\u3002";
          else if (previous.monitor.expires_at) element11("guidance-monitor-status").textContent = "\u672C\u8F6E\u89C2\u5BDF\u5DF2\u7ED3\u675F\u3002\u9700\u8981\u65F6\u53EF\u91CD\u65B0\u6388\u6743\u3002";
        }
        if (["start", "advance", "previous", "skip", "resume"].includes(action)) announceStep();
        notify2(action === "pause" ? "\u5DF2\u6682\u505C\u6307\u5BFC\u3002" : "\u5DF2\u8BB0\u5F55\u672C\u6B21\u6B65\u9AA4\u64CD\u4F5C\u3002");
      } catch (error) {
        if (run?.id === previous.id && previous.monitor.expires_at) await stop("\u6B65\u9AA4\u5207\u6362\u5931\u8D25\uFF0C\u89C2\u5BDF\u5DF2\u6682\u505C\uFF0C\u8BF7\u5237\u65B0\u4F1A\u8BDD\u6838\u5BF9\u3002");
        throw error;
      } finally {
        busy = false;
        render();
      }
    }
    function getFrame(epoch) {
      const capture = activeCapture();
      if (!capture) throw new Error("\u8BF7\u5148\u6253\u5F00\u672C\u5B9E\u9A8C\u7684\u672C\u673A\u91C7\u96C6\u7A97\u53E3\u5E76\u542F\u52A8\u771F\u5B9E\u76F4\u64AD\u3002");
      const requestId = operationId();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          if (pending?.id === requestId) pending = null;
          reject(new Error("\u91C7\u96C6\u7A97\u53E3\u672A\u5728 8 \u79D2\u5185\u8FD4\u56DE\u65B0\u753B\u9762\uFF0C\u672A\u8C03\u7528 AI\u3002"));
        }, 8e3);
        pending = { id: requestId, resolve: (frame) => {
          clearTimeout(timeout);
          pending = null;
          resolve(frame);
        }, reject: (error) => {
          clearTimeout(timeout);
          pending = null;
          reject(error);
        } };
        capture.source.postMessage({ protocol: captureProtocol, nonce: capture.nonce, type: "request-observation", requestId, epoch }, capture.origin);
      });
    }
    function schedule(current, delay) {
      timer = setTimeout(() => void tick(current), delay);
    }
    async function sceneSignature(frame) {
      const bitmap = await createImageBitmap(new Blob([frame.image], { type: "image/jpeg" }));
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 16;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0, 24, 16);
        const { data } = context.getImageData(0, 0, 24, 16);
        return Array.from({ length: 24 * 16 * 3 }, (_, index) => data[Math.floor(index / 3) * 4 + index % 3]);
      } finally {
        bitmap.close();
      }
    }
    async function tick(current) {
      const valid2 = () => watching && current === watchGeneration;
      if (!valid2()) return;
      const next = () => schedule(current, run.monitor.interval_s * 1e3);
      try {
        if (!location.hash.startsWith("#glasses") || !activeCapture()) {
          await stop("\u5DF2\u79BB\u5F00\u76F4\u64AD\u6307\u5BFC\uFF0C\u753B\u9762\u6838\u5BF9\u5DF2\u505C\u6B62\u3002");
          return;
        }
        if (run.monitor.expires_at <= Date.now() || run.monitor.used >= run.monitor.maximum) {
          await stop("\u672C\u8F6E\u89C2\u5BDF\u6388\u6743\u5DF2\u7ED3\u675F\uFF0C\u5F55\u50CF\u4E0E\u6B65\u9AA4\u63D0\u793A\u4ECD\u53EF\u7EE7\u7EED\u3002");
          return;
        }
        if (liveOnline === false) {
          element11("guidance-monitor-status").textContent = "\u76F4\u64AD\u6682\u65F6\u65AD\u5F00\uFF0C\u753B\u9762\u5206\u6790\u5DF2\u6682\u505C\u3002";
          next();
          return;
        }
        if (viewDark && !oneFrame) {
          element11("guidance-monitor-status").textContent = "\u753B\u9762\u8FC7\u6697\uFF0C\u672C\u8F6E\u672A\u53D1\u9001\u7ED9 AI\u3002";
          next();
          return;
        }
        if (run.monitor.busy) {
          const refreshed = await request("/api/guidance/get", { run_id: run.id });
          if (!valid2()) return;
          run = refreshed;
          if (run.monitor.busy) {
            schedule(current, 2500);
            return;
          }
        }
        const epoch = run.monitor.epoch;
        const earlier = await getFrame(epoch);
        if (!valid2()) return;
        let frame = earlier;
        if (!oneFrame) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          if (!valid2()) return;
          frame = await getFrame(epoch);
          if (!valid2()) return;
          const scene = await sceneSignature(frame);
          if (!valid2()) return;
          const difference = lastScene && scene.reduce((sum, value, index) => sum + Math.abs(lastScene[index] - value), 0) / scene.length;
          if (lastScene && difference < 3) {
            element11("guidance-monitor-status").textContent = "\u753B\u9762\u53D8\u5316\u8F83\u5C0F\uFF0C\u672C\u8F6E\u6CA1\u6709\u53D1\u9001\u3002";
            next();
            return;
          }
          lastScene = scene;
        }
        controller = new AbortController();
        element11("guidance-monitor-status").textContent = "\u6B63\u5728\u6838\u5BF9\u5F53\u524D\u6B65\u9AA4\u7684\u753B\u9762\u2026";
        const photo = (item) => ({ captured_at: item.capturedAt, width: item.width, height: item.height, image: base64(new Uint8Array(item.image)), video: videoPosition(item.video) });
        const response = await request("/api/guidance/observe", {
          run_id: run.id,
          epoch,
          source_nonce: activeCapture()?.nonce,
          operation_id: frame.requestId,
          ...photo(frame),
          ...oneFrame ? {} : { previous_frame: photo(earlier) }
        }, { signal: controller.signal });
        if (!valid2()) return;
        controller = null;
        run = response.run;
        frames.set(response.event.id, frame);
        while (frames.size > 5) frames.delete(frames.keys().next().value);
        if (response.event.status !== "complete") {
          render();
          throw new Error(response.event.data.error || "\u89C2\u5BDF\u5DF2\u8FC7\u671F\uFF0C\u672A\u7528\u4E8E\u5F53\u524D\u6B65\u9AA4\u3002");
        }
        const result = response.event.data.result, late = liveOnline === false || viewDark || Date.now() - Date.parse(frame.capturedAt) > 15e3;
        const evidence = result.visible_evidence.length > 0;
        const warning = evidence && result.visibility === "clear" && result.suspected_deviations.length > 0;
        if (result.visibility === "unclear" || !evidence) alert2 = "\u753B\u9762\u770B\u4E0D\u6E05\uFF0C\u8BF7\u8C03\u6574\u89C6\u89D2\u6216\u4EBA\u5DE5\u786E\u8BA4\u5F53\u524D\u6B65\u9AA4\u3002";
        else if (warning) alert2 = "\u7591\u4F3C\u504F\u5DEE \xB7 " + result.suspected_deviations[0] + " \u8BF7\u6838\u5BF9\u5F53\u524D\u6B65\u9AA4\u7684\u8981\u6C42\u3002";
        else alert2 = "\u672C\u6B21\u753B\u9762\u5DF2\u6838\u5BF9\uFF0C\u672A\u53D1\u73B0\u660E\u663E\u504F\u5DEE\u3002\u8BF7\u4EBA\u5DE5\u786E\u8BA4\u672C\u6B65\u9AA4\u3002";
        if (late) alert2 = "\u672C\u8F6E\u7ED3\u679C\u5DF2\u5F52\u5165\u65F6\u95F4\u7EBF\uFF0C\u8BF7\u6309\u5F53\u524D\u6B65\u9AA4\u7EE7\u7EED\u6838\u5BF9\u3002";
        if (!late && (warning || result.visibility === "unclear" || !evidence) && element11("guidance-voice").checked && element11("guidance-speak-alerts").checked && lastSpokenAlert !== alert2) {
          lastSpokenAlert = alert2;
          speak(alert2);
        }
        render();
        if (run.monitor.used >= run.monitor.maximum) {
          await stop("\u672C\u8F6E\u89C2\u5BDF\u6B21\u6570\u5DF2\u7528\u5B8C\uFF0C\u5F55\u50CF\u4E0E\u6B65\u9AA4\u63D0\u793A\u4ECD\u53EF\u7EE7\u7EED\u3002", true, true);
          return;
        }
        element11("guidance-monitor-status").textContent = "\u5DF2\u5B8C\u6210 " + run.monitor.used + "/" + run.monitor.maximum + " \u6B21\u89C2\u5BDF\u3002\u4E0B\u6B21\u91C7\u6837\u81F3\u5C11\u95F4\u9694 " + run.monitor.interval_s + " \u79D2\u3002";
        next();
      } catch (error) {
        if (!valid2()) return;
        if ((liveOnline === false || error.captureUnavailable) && activeCapture()) {
          element11("guidance-monitor-status").textContent = "\u76F4\u64AD\u65AD\u5F00\uFF0C\u7B49\u5F85\u65B0\u753B\u9762\u540E\u7EE7\u7EED\u3002";
          next();
          return;
        }
        await stop("\u89C2\u5BDF\u5DF2\u6682\u505C \xB7 " + error.message + "\u3002\u5F55\u50CF\u53EF\u7EE7\u7EED\u3002");
        notify2("\u53EF\u4EE5\u5237\u65B0\u65F6\u95F4\u7EBF\u6838\u5BF9\u5DF2\u7ECF\u63D0\u4EA4\u7684\u8BF7\u6C42\u3002");
      }
    }
    async function start(once) {
      if (busy) return;
      const capture = activeCapture(), previous = run;
      if (!previous || !capture) throw new Error("\u8BF7\u5148\u9009\u62E9\u6307\u5BFC\u4F1A\u8BDD\u5E76\u6253\u5F00\u672C\u5B9E\u9A8C\u7684\u91C7\u96C6\u7A97\u53E3\u3002");
      if (!authorised()) throw new Error("\u8BF7\u5148\u5206\u522B\u786E\u8BA4\u4E09\u9879\u6388\u6743\u3002");
      const generationAtStart = watchGeneration;
      busy = true;
      oneFrame = once;
      lastScene = null;
      lastSpokenAlert = "";
      render();
      try {
        const enabled = await request("/api/guidance/action", { run_id: previous.id, revision: previous.revision, operation_id: operationId(), action: "enable", image_consent: true, sop_consent: true, cost_consent: true, capture_ticket: capture.ticket, source_nonce: capture.nonce, interval_s: Number(element11("guidance-interval").value), maximum: once ? 1 : Number(element11("guidance-maximum").value) });
        if (run?.id !== previous.id || generationAtStart !== watchGeneration || activeCapture()?.nonce !== capture.nonce || !authorised() || !location.hash.startsWith("#glasses")) {
          const revoked = await request("/api/guidance/action", { run_id: enabled.id, revision: enabled.revision, operation_id: operationId(), action: "stop" });
          if (run?.id === revoked.id && run.revision < revoked.revision) run = revoked;
          return;
        }
        run = enabled;
        watching = true;
        watchGeneration++;
        render();
        void tick(watchGeneration);
      } finally {
        busy = false;
        render();
      }
    }
    for (const key2 of ["image", "sop", "cost"]) element11("guidance-" + key2 + "-consent").onchange = () => {
      if (watching) void stop("\u6388\u6743\u5DF2\u64A4\u56DE\uFF0C\u89C2\u5BDF\u5DF2\u505C\u6B62\u3002");
      render();
    };
    element11("guidance-check").onclick = () => {
      const target = element11("guidance-preflight");
      target.replaceChildren();
      let issues;
      try {
        issues = auditProtocol(element11("guidance-protocol").value, parsedProtocol());
      } catch {
        issues = ["\u65E0\u6CD5\u8BFB\u53D6 JSON \u6D41\u7A0B\uFF0C\u8BF7\u68C0\u67E5\u683C\u5F0F\u3002"];
      }
      const label = document.createElement("strong");
      label.textContent = issues.length ? "\u9700\u8981\u6838\u5BF9 " + issues.length + " \u5904" : "\u7ED3\u6784\u68C0\u67E5\u5DF2\u901A\u8FC7\uFF0C\u8BF7\u786E\u8BA4\u534F\u8BAE\u5185\u5BB9\u3002";
      target.append(label);
      if (issues.length) {
        const list = document.createElement("ul");
        for (const issue of issues) {
          const item = document.createElement("li");
          item.textContent = issue;
          list.append(item);
        }
        target.append(list);
      }
    };
    section.addEventListener("input", (event) => {
      if (["guidance-protocol", "guidance-title", "guidance-source"].includes(event.target.id)) {
        element11("guidance-preflight").replaceChildren();
        element11("guidance-reviewed").checked = false;
      }
    });
    element11("guidance-demo").onclick = () => {
      element11("guidance-title").value = demo.title;
      element11("guidance-source").value = demo.source;
      element11("guidance-protocol").value = JSON.stringify(demo, null, 2);
      element11("guidance-reviewed").checked = false;
    };
    element11("guidance-from-note").onclick = () => safe3(async () => {
      const entry = await request("/api/notebook/entry/" + entryId);
      element11("guidance-title").value = entry.data.title + " \xB7 \u64CD\u4F5C\u6307\u5BFC";
      element11("guidance-source").value = "\u7528\u6237\u5B9E\u9A8C\u6B65\u9AA4\uFF0C\u5F85\u4EBA\u5DE5\u6838\u5BF9";
      element11("guidance-protocol").value = entry.data.procedure || "";
      element11("guidance-reviewed").checked = false;
      notify2("\u4EC5\u590D\u5236\u6B65\u9AA4\u6587\u5B57\uFF0C\u5C1A\u672A\u521B\u5EFA\u6307\u5BFC\u6216\u53D1\u9001 AI\uFF1B\u8BF7\u6574\u7406\u4E3A\u6BCF\u884C\u4E00\u6B65\u5E76\u6838\u5BF9\u3002");
    });
    element11("guidance-import").onclick = () => element11("guidance-file").click();
    element11("guidance-file").onchange = () => safe3(async () => {
      const file = element11("guidance-file").files[0];
      try {
        if (!file || file.size > 3e4) throw new Error("\u8BF7\u9009\u62E9 30 KB \u5185\u7684\u6587\u672C\u6216 JSON SOP\u3002");
        const text2 = await file.text();
        element11("guidance-protocol").value = text2;
        element11("guidance-reviewed").checked = false;
        if (file.name.endsWith(".json")) {
          const value = JSON.parse(text2);
          element11("guidance-title").value = value.protocol?.title || value.title || file.name;
          element11("guidance-source").value = value.protocol?.source || value.source || "\u7528\u6237\u5BFC\u5165\uFF0C\u5F85\u6838\u5BF9";
          if (value.protocol) element11("guidance-protocol").value = JSON.stringify(value.protocol, null, 2);
        } else {
          element11("guidance-title").value = file.name;
          element11("guidance-source").value = "\u7528\u6237\u5BFC\u5165\uFF0C\u5F85\u6838\u5BF9";
        }
      } finally {
        element11("guidance-file").value = "";
      }
    });
    element11("guidance-create").onclick = () => safe3(async () => {
      if (!entryId) throw new Error("\u8BF7\u5148\u9009\u62E9\u76EE\u6807\u5B9E\u9A8C\u3002");
      if (!element11("guidance-reviewed").checked) throw new Error("\u8BF7\u5148\u4EBA\u5DE5\u6838\u5BF9 SOP\u3002");
      busy = true;
      render();
      try {
        const created = await request("/api/guidance/create", { entry_id: entryId, operation_id: createId, protocol: parsedProtocol(), reviewed: true });
        createId = operationId();
        await load(created.id);
        element11("guidance-create-panel").open = false;
        notify2("\u4F1A\u8BDD\u5DF2\u521B\u5EFA\uFF1B\u6CA1\u6709\u81EA\u52A8\u5F00\u542F AI \u6216\u5B9E\u9A8C\u64CD\u4F5C\u3002");
      } finally {
        busy = false;
        render();
      }
    });
    for (const action of ["start", "pause", "resume", "previous", "skip"]) element11("guidance-" + action).onclick = () => safe3(() => control(action));
    element11("guidance-next").onclick = () => safe3(() => control("advance"));
    element11("guidance-read").onclick = () => {
      if (run) speak(run.protocol.steps[run.step_index].title + "\u3002" + run.protocol.steps[run.step_index].instruction);
    };
    element11("guidance-watch").onclick = () => safe3(() => start(false));
    element11("guidance-once").onclick = () => safe3(() => start(true));
    element11("guidance-stop").onclick = () => safe3(() => stop());
    element11("guidance-refresh").onclick = () => safe3(async () => {
      await stop("\u5DF2\u505C\u6B62\u672C\u9875\u89C2\u5BDF\uFF0C\u6B63\u5728\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7ED3\u679C\u3002");
      resetConsent();
      await load();
    });
    element11("guidance-runs").onchange = () => safe3(async () => {
      await stop("\u6307\u5BFC\u4F1A\u8BDD\u5207\u6362\uFF0C\u89C2\u5BDF\u5DF2\u505C\u6B62\u3002");
      resetConsent();
      await load(element11("guidance-runs").value);
    });
    element11("guidance-export").onclick = () => {
      if (run) {
        const exported = { ...run };
        delete exported.monitor;
        delete exported.source_nonce;
        saveBlob(new Blob([JSON.stringify({ schema: "colorlens-guidance-1", ...exported, notice: "AI \u89C2\u5BDF\u5F85\u4EBA\u5DE5\u6838\u9A8C\uFF0C\u975E\u4EEA\u5668\u6570\u636E\u6216\u5408\u89C4\u7B7E\u7F72\u3002" }, null, 2)], { type: "application/json" }), "\u955C\u6790\u6307\u5BFC-" + run.id + ".json");
      }
    };
    element11("guidance-report").onclick = () => safe3(async () => {
      if (!run) return;
      const exported = { ...run };
      delete exported.monitor;
      delete exported.source_nonce;
      const digest = await sha(JSON.stringify(exported));
      const text2 = ["\u3010\u5B9E\u9A8C\u64CD\u4F5C\u6307\u5BFC\u6458\u8981\uFF1AAI \u89C2\u5BDF\u9700\u4EBA\u5DE5\u6838\u9A8C\u3011", run.protocol.title, "\u65B9\u6848\u6765\u6E90\uFF1A" + run.protocol.source, "\u4F1A\u8BDD\uFF1A" + run.id, "\u72B6\u6001\uFF1A" + run.status, ...run.events.slice(-25).map((event) => `${event.created_at} \xB7 ${event.kind} \xB7 ${event.status} \xB7 ${event.data.result?.observation || event.data.error || event.data.reason || event.data.decision || ""}`), "\u4E0D\u4EE3\u8868\u5B9E\u9A8C\u6210\u529F\u3001\u4EEA\u5668\u5B9A\u91CF\u6216\u5408\u89C4\u7535\u5B50\u7B7E\u540D\u3002"].join("\n");
      await queue({ kind: "text", id: uuidFromHex(digest), source: "\u5B9E\u9A8C\u64CD\u4F5C\u6307\u5BFC\u6458\u8981\uFF08\u5F85\u4EBA\u5DE5\u590D\u6838\uFF09", capturedAt: (/* @__PURE__ */ new Date()).toISOString(), text: text2, reviewed: false });
      notify2("\u6458\u8981\u5DF2\u8FDB\u5165\u4E0A\u65B9\u5F85\u4FDD\u5B58\u533A\uFF1B\u6838\u5BF9\u5E76\u52FE\u9009\u540E\u624D\u4F1A\u5199\u5165\u5B9E\u9A8C\u6B63\u6587\u3002");
    });
    element11("guidance-voice").onchange = () => {
      if (!element11("guidance-voice").checked) window.speechSynthesis?.cancel();
    };
    window.addEventListener("hashchange", () => {
      if (watching && !location.hash.startsWith("#glasses")) void stop("\u5DF2\u79BB\u5F00\u91C7\u96C6\u9875\uFF0CAI \u89C2\u5BDF\u5DF2\u505C\u6B62\u3002");
    });
    window.addEventListener("pagehide", () => {
      const previous = run;
      cancelLocal();
      if (previous?.monitor.expires_at) void fetch("/api/guidance/action", { method: "POST", headers: { "Content-Type": "application/json", "X-ColorLens-Token": window.COLORLENS.token }, body: JSON.stringify({ run_id: previous.id, revision: previous.revision, operation_id: operationId(), action: "stop" }), keepalive: true }).catch(() => {
      });
    });
    setInterval(renderTimer, 1e3);
    return {
      select,
      connected() {
        if (watching && !location.hash.startsWith("#glasses")) void stop("\u5DF2\u79BB\u5F00\u91C7\u96C6\u9875\uFF0C\u753B\u9762\u6838\u5BF9\u5DF2\u505C\u6B62\u3002");
        availability();
        display();
      },
      disconnect() {
        liveOnline = null;
        viewDark = false;
        recentVideo = null;
        void stop("\u91C7\u96C6\u7A97\u53E3\u5DF2\u5173\u95ED\u6216\u5207\u6362\uFF0CAI \u89C2\u5BDF\u5DF2\u505C\u6B62\u3002");
      },
      receive(message) {
        if (message.type === "guide-live-status") {
          recentVideo = videoPosition(message.video);
          const dark = Boolean(message.online && message.dark);
          if (dark !== viewDark) {
            viewDark = dark;
            if (viewDark && run?.status === "running" && element11("guidance-voice").checked) speak("\u753B\u9762\u8FC7\u6697\uFF0C\u8BF7\u68C0\u67E5\u955C\u5934\u6216\u8C03\u6574\u89C6\u89D2\u3002");
            display();
          }
          if (liveOnline !== message.online) {
            liveOnline = message.online;
            if (!liveOnline && watching) {
              alert2 = "\u76F4\u64AD\u6682\u65F6\u65AD\u5F00\uFF0C\u753B\u9762\u5206\u6790\u6682\u505C\u3002";
              display();
            }
            if (liveOnline && alert2.startsWith("\u76F4\u64AD\u6682\u65F6\u65AD\u5F00")) {
              alert2 = "\u76F4\u64AD\u5DF2\u6062\u590D\uFF0C\u7B49\u5F85\u4E0B\u4E00\u8F6E\u89C2\u5BDF\u3002";
              display();
            }
            availability();
          }
          return;
        }
        if (message.type === "guide-command") {
          if (!run || busy) return;
          if (message.command === "repeat") {
            announceStep();
            return;
          }
          const allowed = run.status === "running" ? ["advance", "pause"] : run.status === "paused" ? ["resume"] : [];
          if (allowed.includes(message.command)) void safe3(() => control(message.command, { spoken: true, video: message.video }));
          return;
        }
        if (!pending || message.requestId !== pending.id) return;
        if (message.type === "observation-unavailable") {
          const error = new Error(message.reason);
          error.captureUnavailable = /没有新鲜的直播画面|本机接收尚未开启/.test(message.reason);
          pending.reject(error);
        } else pending.resolve(message);
      },
      reset() {
        cancelLocal();
        run = null;
        entryId = null;
        frames.clear();
        recentVideo = null;
        liveOnline = null;
        viewDark = false;
        alert2 = "";
        resetConsent();
        render();
      }
    };
  }

  // src/color-calibration.mjs
  var ensure = (value, message) => {
    if (!value) throw new Error(message);
  };
  var linearColor = (rgb2) => rgb2.map((value) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  var encoded = (value) => 255 * (value <= 31308e-7 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  function validRgb(rgb2) {
    return Array.isArray(rgb2) && rgb2.length === 3 && rgb2.every((value) => Number.isFinite(value) && value >= 0 && value <= 255);
  }
  function solve(matrix, values) {
    const size = values.length, system = matrix.map((row, index) => [...row, values[index]]);
    for (let column = 0; column < size; column++) {
      let pivot = column;
      for (let row = column + 1; row < size; row++) if (Math.abs(system[row][column]) > Math.abs(system[pivot][column])) pivot = row;
      ensure(Math.abs(system[pivot][column]) > 1e-9, "\u8272\u5757\u4FE1\u606F\u4E0D\u8DB3\u6216\u5B54\u677F\u56DB\u89D2\u9000\u5316\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002");
      [system[column], system[pivot]] = [system[pivot], system[column]];
      const scale = system[column][column];
      for (let index = column; index <= size; index++) system[column][index] /= scale;
      for (let row = 0; row < size; row++) {
        if (row === column) continue;
        const factor = system[row][column];
        for (let index = column; index <= size; index++) system[row][index] -= factor * system[column][index];
      }
    }
    return system.map((row) => row[size]);
  }
  function applyColorMatrix(rgb2, matrix) {
    ensure(validRgb(rgb2) && Array.isArray(matrix) && matrix.length === 3 && matrix.every((row) => Array.isArray(row) && row.length === 4 && row.every(Number.isFinite)), "\u989C\u8272\u77E9\u9635\u65E0\u6548\u3002");
    const input = [...linearColor(rgb2), 1], output = matrix.map((row) => row.reduce((sum, value, index) => sum + value * input[index], 0));
    return { rgb: output.map((value) => encoded(Math.max(0, Math.min(1, value)))), clipped: output.some((value) => value < -1e-3 || value > 1.001) };
  }
  function fitColorMatrix(current, baseline) {
    ensure(Array.isArray(current) && current.length >= 6 && current.length <= 24 && Array.isArray(baseline) && current.length === baseline.length && [...current, ...baseline].every(validRgb), "\u591A\u8272\u5757\u6821\u6B63\u9700\u8981 6\u201324 \u4E2A\u5BF9\u5E94\u8272\u5757\u3002");
    const design = current.map((rgb2) => [...linearColor(rgb2), 1]), target = baseline.map(linearColor);
    const normal = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_2, column) => design.reduce((sum, values) => sum + values[row] * values[column], 0)));
    const matrix = Array.from({ length: 3 }, (_, channel) => solve(normal, Array.from({ length: 4 }, (_2, column) => design.reduce((sum, values, index) => sum + values[column] * target[index][channel], 0))));
    ensure(matrix.flat().every((value) => Number.isFinite(value) && Math.abs(value) < 20), "\u989C\u8272\u77E9\u9635\u4E0D\u7A33\u5B9A\uFF0C\u8BF7\u589E\u52A0\u4E0D\u540C\u989C\u8272\u7684\u53C2\u8003\u5757\u3002");
    const residual = current.reduce((sum, rgb2, index) => sum + deltaE(rgbLab(applyColorMatrix(rgb2, matrix).rgb), rgbLab(baseline[index])), 0) / current.length;
    ensure(Number.isFinite(residual) && residual <= 5, "\u8272\u5361\u62DF\u5408\u8BEF\u5DEE\u8FC7\u5927\uFF0C\u8BF7\u68C0\u67E5\u987A\u5E8F\u3001\u53CD\u5149\u548C\u4F4D\u7F6E\u3002");
    return { matrix, residual };
  }
  function plateProjection(corners, width, height) {
    ensure(Array.isArray(corners) && corners.length === 4 && corners.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0 && point.x < width && point.y < height), "\u8BF7\u6309\u5DE6\u4E0A\u3001\u53F3\u4E0A\u3001\u53F3\u4E0B\u3001\u5DE6\u4E0B\u9009\u53D6\u56DB\u89D2\u3002");
    for (let index = 0; index < 4; index++) {
      const first2 = corners[index], second = corners[(index + 1) % 4], third = corners[(index + 2) % 4];
      ensure((second.x - first2.x) * (third.y - second.y) - (second.y - first2.y) * (third.x - second.x) > 10, "\u5B54\u677F\u56DB\u89D2\u987A\u5E8F\u4EA4\u53C9\u3001\u65B9\u5411\u9519\u8BEF\u6216\u533A\u57DF\u8FC7\u5C0F\u3002");
    }
    const design = [], target = [];
    for (const [index, [horizontal, vertical]] of [[0, 0], [1, 0], [1, 1], [0, 1]].entries()) {
      const point = corners[index];
      design.push([horizontal, vertical, 1, 0, 0, 0, -horizontal * point.x, -vertical * point.x]);
      target.push(point.x);
      design.push([0, 0, 0, horizontal, vertical, 1, -horizontal * point.y, -vertical * point.y]);
      target.push(point.y);
    }
    const coefficients = solve(design, target);
    return (horizontal, vertical) => {
      const divisor = coefficients[6] * horizontal + coefficients[7] * vertical + 1;
      ensure(divisor > 1e-6, "\u5B54\u677F\u900F\u89C6\u89D2\u5EA6\u8FC7\u5927\u3002");
      return { x: (coefficients[0] * horizontal + coefficients[1] * vertical + coefficients[2]) / divisor, y: (coefficients[3] * horizontal + coefficients[4] * vertical + coefficients[5]) / divisor };
    };
  }
  function projectedWells(width, height, pixels, corners, rows2 = 8, columns = 12) {
    ensure([[2, 3], [3, 4], [4, 6], [6, 8], [8, 12]].some((pair) => pair[0] === rows2 && pair[1] === columns) && pixels.length === width * height * 4, "\u5B54\u677F\u7C7B\u578B\u6216\u56FE\u50CF\u65E0\u6548\u3002");
    const project = plateProjection(corners, width, height), wells = [];
    for (let row = 0; row < rows2; row++) for (let column = 0; column < columns; column++) {
      const totals = [0, 0, 0], seen = /* @__PURE__ */ new Set();
      let clipped = 0;
      for (let vertical = 0; vertical < 7; vertical++) for (let horizontal = 0; horizontal < 7; horizontal++) {
        const point = project((column + 0.3 + horizontal / 15) / columns, (row + 0.3 + vertical / 15) / rows2), left = Math.round(point.x), top = Math.round(point.y);
        ensure(left >= 0 && top >= 0 && left < width && top < height, "\u5B54\u4F4D\u8D8A\u51FA\u753B\u9762\u3002");
        const position = (top * width + left) * 4;
        if (seen.has(position)) continue;
        seen.add(position);
        for (let channel = 0; channel < 3; channel++) totals[channel] += pixels[position + channel];
        if ([0, 1, 2].some((channel) => pixels[position + channel] >= 250)) clipped++;
      }
      ensure(seen.size >= 9, "\u90E8\u5206\u5B54\u4F4D\u50CF\u7D20\u4E0D\u8DB3\uFF0C\u8BF7\u9760\u8FD1\u6216\u51CF\u5C0F\u62CD\u6444\u503E\u89D2\u3002");
      wells.push({ label: String.fromCharCode(65 + row) + (column + 1), rgb: totals.map((value) => value / seen.size), clipped: clipped / seen.size });
    }
    return wells;
  }

  // src/color-session.mjs
  var ensure2 = (value, message) => {
    if (!value) throw new Error(message);
  };
  var rgb = (value) => {
    ensure2(Array.isArray(value) && value.length === 3 && value.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255), "\u7ED3\u679C\u989C\u8272\u6570\u636E\u65E0\u6548\u3002");
    return [...value];
  };
  var scalar = (value) => {
    ensure2(Number.isFinite(value) && value >= 0 && value <= 1e3, "\u7ED3\u679C\u6570\u503C\u65E0\u6548\u3002");
    return value;
  };
  var timestamp = (value) => {
    ensure2(typeof value === "string" && value.length < 40 && Number.isFinite(Date.parse(value)), "\u7ED3\u679C\u65F6\u95F4\u65E0\u6548\u3002");
    return value;
  };
  var patches = (value) => {
    ensure2(Array.isArray(value) && value.length <= 24, "\u8272\u5757\u5217\u8868\u65E0\u6548\u3002");
    return value.map(rgb);
  };
  function validateColorSession(input) {
    ensure2(input?.schema === "colorlens-color-session-1" && ["gray", "matrix"].includes(input.method), "\u4E0D\u662F\u652F\u6301\u7684\u955C\u6790\u663E\u8272\u7ED3\u679C\u3002");
    ensure2(input.baseline && Array.isArray(input.rows) && input.rows.length >= 1 && input.rows.length <= 200, "\u7ED3\u679C\u65F6\u95F4\u70B9\u6570\u91CF\u65E0\u6548\u3002");
    const baseline = { reference: rgb(input.baseline.reference), sample: rgb(input.baseline.sample), patches: patches(input.baseline.patches ?? []) };
    ensure2(baseline.patches.length <= 24 && (input.method !== "matrix" || baseline.patches.length >= 6), "\u57FA\u51C6\u8272\u5757\u6570\u91CF\u65E0\u6548\u3002");
    const rows2 = input.rows.map((row) => {
      ensure2(row && Array.isArray(row.wells) && [0, 6, 12, 24, 48, 96].includes(row.wells.length), "\u5B54\u4F4D\u6570\u636E\u65E0\u6548\u3002");
      const labels2 = /* @__PURE__ */ new Set();
      const wells = row.wells.map((well) => {
        ensure2(well && typeof well.label === "string" && /^[A-H](?:[1-9]|1[0-2])$/.test(well.label) && !labels2.has(well.label), "\u5B54\u4F4D\u7F16\u53F7\u65E0\u6548\u6216\u91CD\u590D\u3002");
        labels2.add(well.label);
        ensure2(Number.isFinite(well.clipped) && well.clipped >= 0 && well.clipped <= 1, "\u5B54\u4F4D\u9971\u548C\u6BD4\u4F8B\u65E0\u6548\u3002");
        return { label: well.label, rgb: rgb(well.rgb), corrected: rgb(well.corrected), clipped: well.clipped };
      });
      const currentPatches = patches(row.patches ?? []);
      ensure2(input.method !== "matrix" || currentPatches.length === baseline.patches.length, "\u7ED3\u679C\u8272\u5757\u6570\u91CF\u65E0\u6548\u3002");
      return { time: timestamp(row.time), raw: scalar(row.raw), adjusted: scalar(row.adjusted), reference: rgb(row.reference), sample: rgb(row.sample), corrected: rgb(row.corrected), patches: currentPatches, residual: scalar(row.residual ?? 0), wells };
    });
    ensure2(rows2.every((row, index) => !index || Date.parse(row.time) >= Date.parse(rows2[index - 1].time)), "\u7ED3\u679C\u65F6\u95F4\u987A\u5E8F\u9519\u8BEF\u3002");
    return { schema: input.schema, method: input.method, createdAt: timestamp(input.createdAt), baseline, rows: rows2, notice: "\u6765\u6E90\u663E\u8272\u6570\u636E\uFF1B\u4E0D\u542B\u539F\u59CB\u56FE\u50CF\u3001\u8D26\u53F7\u6216\u91C7\u96C6\u6388\u6743\u3002\u5BFC\u5165\u53EA\u8BFB\uFF0C\u4E0D\u6062\u590D\u6D4B\u91CF\u3002" };
  }

  // web/color-trend.mjs
  var linear = (value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  var encode = (value) => 255 * (value <= 31308e-7 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  function correctColor(sample, reference, baseline) {
    if (![sample, reference, baseline].every((values) => Array.isArray(values) && values.length === 3 && values.every((value) => Number.isFinite(value) && value >= 0 && value <= 255))) throw new Error("\u989C\u8272\u6570\u636E\u65E0\u6548\u3002");
    const gain = reference.map((value, index) => linear(baseline[index]) / linear(value));
    if (reference.some((value) => value <= 8 || value >= 250) || baseline.some((value) => value <= 8 || value >= 250) || gain.some((value) => !Number.isFinite(value) || value < 0.5 || value > 2)) throw new Error("\u53C2\u8003\u8272\u5757\u8FC7\u6697\u3001\u9971\u548C\u6216\u53D8\u5316\u8FC7\u5927\uFF1B\u8BF7\u8C03\u6574\u753B\u9762\u5E76\u91CD\u65B0\u8BBE\u5B9A\u57FA\u51C6\u3002");
    const corrected = sample.map((value, index) => linear(value) * gain[index]);
    return { rgb: corrected.map((value) => Math.max(0, Math.min(255, encode(value)))), clipped: corrected.some((value) => value > 1) };
  }
  function mountColorTrend({ root, getCapture, getEntryId, queue }) {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/color-trend.css";
    document.head.append(stylesheet);
    const section = document.createElement("section");
    section.className = "panel color-trend";
    section.id = "color-trend";
    section.innerHTML = `<h2>\u663E\u8272\u66F2\u7EBF\u4E0E\u5B54\u677F \xB7 \u5B9E\u9A8C\u9884\u89C8</h2><p>\u5728\u540C\u4E00\u753B\u9762\u4E2D\u653E\u7F6E\u7A33\u5B9A\u7684\u4E2D\u6027\u7070\u53C2\u8003\u5361\u548C\u6837\u54C1\uFF0C\u56FA\u5B9A\u773C\u955C\u53CA\u6837\u54C1\u3002\u5148\u53D6\u4E00\u5E27\uFF0C\u5206\u522B\u62D6\u6846\u9009\u53C2\u8003\u5361\u3001\u6837\u54C1\u6216\u5B54\u677F\uFF0C\u518D\u8BBE\u4E3A\u57FA\u51C6\u3002</p><p class="cloud-warning">\u652F\u6301\u7070\u5361\u53CA\u591A\u8272\u5757\u77E9\u9635\u7684\u9996\u5E27\u76F8\u5BF9\u6821\u6B63\uFF1B\u5149\u8C31\u53D8\u5316\u3001\u81EA\u52A8\u66DD\u5149\u3001\u538B\u7F29\u3001\u79FB\u52A8\u4E0E\u53CD\u5149\u4ECD\u4F1A\u9020\u6210\u8BEF\u5DEE\u3002\u7ED3\u679C\u662F\u56FE\u50CF\u989C\u8272\u53D8\u5316\uFF0C\u4E0D\u662F\u5438\u5149\u5EA6\u3001\u6D53\u5EA6\u6216\u5B9E\u9A8C\u7ED3\u8BBA\u3002</p><div class="cloud-actions"><button class="button secondary" id="color-frame">\u4ECE\u773C\u955C\u53D6\u4E00\u5E27</button><label>\u6216\u9009\u62E9\u56FE\u7247<input type="file" id="color-file" accept="image/png,image/jpeg,image/webp"></label><button class="button secondary" id="color-reference">\u6846\u9009\u7070\u5361</button><button class="button secondary" id="color-sample">\u6846\u9009\u6837\u54C1</button><button class="button secondary" id="color-plate">\u6846\u9009 96 \u5B54\u677F</button></div><p id="color-mode" role="status">\u8BF7\u5148\u53D6\u5F97\u753B\u9762\u3002</p><canvas id="color-canvas" aria-label="\u753B\u9762\u6807\u6CE8\u533A\u57DF" style="width:100%;max-width:960px;touch-action:none;display:block;background:#eef2f6"></canvas><div class="cloud-actions"><button class="button primary" id="color-baseline">\u8BBE\u4E3A\u57FA\u51C6\u5E76\u8BB0\u5F55</button><button class="button secondary" id="color-record">\u8BB0\u5F55\u5F53\u524D\u753B\u9762</button><label>\u5468\u671F\u95F4\u9694<select id="color-interval"><option value="15">15 \u79D2</option><option value="30" selected>30 \u79D2</option><option value="60">60 \u79D2</option></select></label><button class="button secondary" id="color-start">\u5F00\u59CB\u5468\u671F\u53D6\u5E27</button><button class="button secondary" id="color-stop">\u505C\u6B62</button><button class="button secondary" id="color-export" data-optic="export">\u5BFC\u51FA CSV</button><button class="button secondary" id="color-reset">\u6E05\u7A7A\u7ED3\u679C</button></div><p id="color-status" role="status" aria-live="polite">\u5C1A\u672A\u5F00\u59CB\u3002\u5168\u90E8\u8BA1\u7B97\u5728\u672C\u673A\u9875\u9762\u8FDB\u884C\uFF1B\u5237\u65B0\u4F1A\u4E22\u5931\u672A\u5BFC\u51FA\u7684\u7ED3\u679C\u3002</p><div class="color-chart-viewport"><svg id="color-chart" viewBox="0 0 600 180" role="img" aria-label="\u539F\u59CB\u548C\u53C2\u8003\u6821\u6B63\u540E\u7684\u8272\u5DEE\u66F2\u7EBF"></svg><p id="color-chart-empty">\u8BB0\u5F55\u57FA\u51C6\u6216\u6253\u5F00\u5DF2\u6709\u7ED3\u679C\u540E\u67E5\u770B\u66F2\u7EBF\u3002</p></div><p>\u8272\u5DEE\u4EE5\u9996\u5E27\u4E3A\u57FA\u51C6\u3002\u8BF7\u6838\u5BF9\u5404\u5E27\u7684\u53C2\u8003\u5361\u4E0E\u6837\u54C1\u4F4D\u7F6E\u3002</p><div id="color-plate-result" style="overflow:auto"></div><div id="color-log" style="overflow:auto;max-height:280px"></div>`;
    root.append(section);
    const element11 = (id) => section.querySelector("#" + id), canvas = element11("color-canvas"), context = canvas.getContext("2d", { willReadFrequently: true }), imageCanvas = document.createElement("canvas"), imageContext = imageCanvas.getContext("2d", { willReadFrequently: true });
    const plot2 = element11("color-chart");
    const series = [
      { key: "raw", name: "\u539F\u59CB \u0394E\u2080\u2080", mark: "color-raw" },
      { key: "adjusted", name: "\u6821\u6B63 \u0394E\u2080\u2080", mark: "color-adjusted" }
    ];
    const inspection = mountChartInspection(plot2.parentElement, series);
    const summaryButton = document.createElement("button");
    summaryButton.className = "button secondary";
    summaryButton.textContent = "\u6458\u8981\u4F20\u5165\u5F85\u4FDD\u5B58\u533A";
    element11("color-export").after(summaryButton);
    const options = document.createElement("div");
    options.className = "cloud-actions";
    options.innerHTML = '<label>\u6821\u6B63\u65B9\u6CD5<select id="color-method"><option value="gray">\u7070\u5361\u76F8\u5BF9\u6821\u6B63</option><option value="matrix">\u591A\u8272\u5757\u77E9\u9635\u6821\u6B63</option></select></label><button id="color-patch" class="button secondary">\u6846\u9009\u8272\u5361\u53C2\u8003\u5757</button><button id="color-undo-patch" class="button secondary">\u64A4\u9500\u672B\u4E2A\u53C2\u8003\u5757</button><label>\u5B54\u677F\u7C7B\u578B<select id="color-layout"><option value="8,12">96 \u5B54</option><option value="6,8">48 \u5B54</option><option value="4,6">24 \u5B54</option><option value="3,4">12 \u5B54</option><option value="2,3">6 \u5B54</option></select></label><button id="color-corners" class="button secondary">\u6309\u56DB\u89D2\u5B9A\u4F4D\u5B54\u677F</button><button id="color-clear-plate" class="button secondary">\u53D6\u6D88\u5B54\u677F</button><button id="color-json" class="button secondary">\u5BFC\u51FA\u5B8C\u6574\u7ED3\u679C JSON</button><label>\u91CD\u65B0\u6253\u5F00\u7ED3\u679C<input id="color-open-result" type="file" accept=".json,application/json"></label><button id="color-save-data" class="button secondary" data-optic="write">\u5B8C\u6574\u7ED3\u679C\u4F20\u5165\u5F85\u4FDD\u5B58\u533A</button>';
    element11("color-mode").before(options);
    const help = document.createElement("p");
    help.textContent = "\u77E9\u9635\u6CD5\uFF1A\u9009 6\u201324 \u4E2A\u4E0D\u540C\u989C\u8272\u4E14\u4F4D\u7F6E\u56FA\u5B9A\u7684\u53C2\u8003\u5757\uFF0C\u4EE5\u9996\u5E27\u4E3A\u76EE\u6807\u3002\u5B54\u677F\u56DB\u89D2\u987A\u5E8F\uFF1A\u5DE6\u4E0A \u2192 \u53F3\u4E0A \u2192 \u53F3\u4E0B \u2192 \u5DE6\u4E0B\uFF1B\u8BF7\u4EBA\u5DE5\u6838\u5BF9\u7F51\u683C\u3002\u5BFC\u5165\u7ED3\u679C\u53EA\u8BFB\uFF0C\u53EF\u67E5\u770B\u3001\u5BFC\u51FA\u6216\u53E6\u5B58\u9644\u4EF6\u3002";
    options.after(help);
    const exports = document.createElement("div");
    exports.className = "cloud-actions color-exports";
    for (const control of [element11("color-export"), summaryButton, element11("color-json"), element11("color-open-result").closest("label"), element11("color-save-data"), element11("color-reset")]) exports.append(control);
    const exportTitle = document.createElement("h3");
    exportTitle.textContent = "\u4FDD\u5B58\u4E0E\u91CD\u65B0\u6253\u5F00";
    element11("color-log").before(exportTitle, exports);
    let mode = "reference", drag = null, reference = null, sample = null, plate = null, frame = null, base = null, rows2 = [], timer = null, pending = null, epoch = crypto.randomUUID().replaceAll("-", ""), watching = false, generation = 0, sourceNonce = null, dirty = false, patches2 = [], corners = [], readOnly = false, imageGeneration = 0;
    const status = (value) => {
      element11("color-status").textContent = value;
    };
    const notify2 = (operation) => Promise.resolve().then(operation).catch((error) => status(error.message)).finally(availability);
    const validRect = (box) => box && box.w >= 10 && box.h >= 10;
    async function confirmResultChange(title, description, invoker) {
      const originalRows = rows2, count = rows2.length, entryId = getEntryId(), route = location.hash;
      if (!await window.ColorLensConfirmAction(title, description, { invoker })) return false;
      if (rows2 !== originalRows || rows2.length !== count || getEntryId() !== entryId || location.hash !== route) {
        status("\u5F53\u524D\u7ED3\u679C\u6216\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u3002");
        return false;
      }
      return true;
    }
    async function configure(invoker) {
      if (readOnly) throw new Error("\u8FD9\u662F\u53EA\u8BFB\u6765\u6E90\u7ED3\u679C\u3002\u8BF7\u5148\u5BFC\u51FA\uFF0C\u518D\u6E05\u7A7A\u7ED3\u679C\u4EE5\u5F00\u59CB\u65B0\u6D4B\u91CF\u3002");
      if (rows2.length && !await confirmResultChange("\u66F4\u6539\u663E\u8272\u8BBE\u7F6E", "\u786E\u8BA4\u540E\u4F1A\u6E05\u7A7A\u672C\u9875\u7ED3\u679C\uFF0C\u5E76\u9700\u91CD\u65B0\u8BBE\u5B9A\u57FA\u51C6\u3002\u9700\u8981\u4FDD\u7559\u65F6\u53EF\u5148\u5BFC\u51FA\u3002", invoker)) return false;
      stop();
      base = null;
      rows2 = [];
      dirty = false;
      return true;
    }
    for (const [id, key2] of [["color-method", "method"], ["color-layout", "layout"]]) {
      const field2 = element11(id);
      field2.onchange = () => notify2(async () => {
        const selected = field2.value;
        if (rows2.length) field2.value = base[key2] ?? field2.value;
        if (!await configure(field2)) return;
        field2.value = selected;
        render();
        draw();
      });
    }
    element11("color-patch").onclick = () => notify2(() => {
      if (readOnly) throw new Error("\u8BF7\u5148\u6E05\u7A7A\u53EA\u8BFB\u7ED3\u679C\u3002");
      stop();
      mode = "patch";
      element11("color-mode").textContent = `\u62D6\u6846\u9009\u7B2C ${patches2.length + 1} \u4E2A\u56FA\u5B9A\u53C2\u8003\u8272\u5757\uFF0C\u6700\u591A 24 \u4E2A\u3002`;
    });
    element11("color-undo-patch").onclick = () => notify2(async () => {
      if (await configure()) {
        patches2.pop();
        draw();
        render();
      }
    });
    element11("color-corners").onclick = () => notify2(async () => {
      if (await configure()) {
        plate = null;
        corners = [];
        mode = "corner";
        render();
        draw();
        element11("color-mode").textContent = "\u4F9D\u6B21\u70B9\u51FB\u5B54\u677F\u5DE6\u4E0A\u3001\u53F3\u4E0A\u3001\u53F3\u4E0B\u3001\u5DE6\u4E0B\u56DB\u89D2\u3002";
      }
    });
    element11("color-clear-plate").onclick = () => notify2(async () => {
      if (await configure()) {
        plate = null;
        corners = [];
        render();
        draw();
      }
    });
    async function sessionData() {
      if (!rows2.length || !base) throw new Error("\u8BF7\u5148\u8BB0\u5F55\u6570\u636E\u3002");
      const content = validateColorSession({ schema: "colorlens-color-session-1", method: base.method || "gray", createdAt: base.createdAt || rows2[0].time, baseline: { reference: base.reference, sample: base.sample, patches: base.patches || [] }, rows: rows2 });
      return { ...content, sha256: await sha(JSON.stringify(content)) };
    }
    element11("color-json").onclick = () => notify2(async () => {
      const data = await sessionData();
      saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "\u955C\u6790-\u5B8C\u6574\u663E\u8272\u7ED3\u679C.json");
      dirty = false;
      status("\u5B8C\u6574\u7ED3\u679C\u5DF2\u53D1\u8D77\u4E0B\u8F7D\uFF1B\u8BF7\u786E\u8BA4\u6587\u4EF6\u4FDD\u5B58\u6210\u529F\u3002");
    });
    element11("color-open-result").onchange = () => notify2(async () => {
      const file = element11("color-open-result").files[0];
      try {
        if (!file) return;
        if (file.size > 8 * 1048576) throw new Error("\u7ED3\u679C JSON \u6700\u5927 8 MB\u3002");
        const parsed = JSON.parse(await file.text()), content = validateColorSession(parsed);
        if (parsed.sha256 !== await sha(JSON.stringify(content))) throw new Error("\u7ED3\u679C\u6821\u9A8C\u5931\u8D25\uFF0C\u6587\u4EF6\u53EF\u80FD\u635F\u574F\u6216\u88AB\u4FEE\u6539\u3002");
        if (dirty && !await confirmResultChange("\u6253\u5F00\u663E\u8272\u7ED3\u679C", "\u6253\u5F00\u6587\u4EF6\u4F1A\u66FF\u6362\u672C\u9875\u672A\u5BFC\u51FA\u7684\u663E\u8272\u6570\u636E\u3002")) return;
        stop();
        imageGeneration++;
        readOnly = true;
        base = { ...content.baseline, method: content.method, createdAt: content.createdAt, entryId: getEntryId() };
        rows2 = content.rows;
        frame = null;
        patches2 = [];
        corners = [];
        reference = null;
        sample = null;
        plate = null;
        dirty = false;
        element11("color-method").value = content.method;
        context.clearRect(0, 0, canvas.width, canvas.height);
        imageContext.clearRect(0, 0, imageCanvas.width, imageCanvas.height);
        render();
        status("\u5DF2\u91CD\u65B0\u6253\u5F00\u5B8C\u6574\u7ED3\u679C\uFF08\u53EA\u8BFB\uFF09\u3002\u4E0D\u6062\u590D\u773C\u955C\u53D6\u5E27\u6216\u539F\u59CB\u56FE\u50CF\uFF1B\u5F00\u59CB\u65B0\u6D4B\u91CF\u524D\u8BF7\u6E05\u7A7A\u3002");
      } finally {
        element11("color-open-result").value = "";
      }
    });
    element11("color-save-data").onclick = () => notify2(async () => {
      const target = getEntryId();
      if (!target || target !== base?.entryId) throw new Error("\u8BF7\u5207\u56DE\u8BE5\u89C2\u5BDF\u6240\u5C5E\u5B9E\u9A8C\uFF1B\u6765\u6E90\u7ED3\u679C\u53EF\u5728\u6253\u5F00\u65F6\u9009\u62E9\u7684\u5B9E\u9A8C\u53E6\u5B58\u3002");
      const data = await sessionData(), key2 = data.sha256.slice(0, 32), resultId = [key2.slice(0, 8), key2.slice(8, 12), key2.slice(12, 16), key2.slice(16, 20), key2.slice(20)].join("-");
      await queue({ kind: "file", entryId: target, id: resultId, source: "\u5B8C\u6574\u663E\u8272\u7ED3\u679C JSON\uFF08\u5F85\u4EBA\u5DE5\u6838\u5BF9\uFF09", capturedAt: (/* @__PURE__ */ new Date()).toISOString(), bytes: new TextEncoder().encode(JSON.stringify(data)), filename: "\u663E\u8272\u5B8C\u6574\u7ED3\u679C-" + data.sha256.slice(0, 12) + ".json", reviewed: false });
      status("\u5B8C\u6574\u6570\u636E\u5DF2\u8FDB\u5165\u4E0A\u65B9\u5F85\u4FDD\u5B58\u533A\uFF1B\u786E\u8BA4\u540E\u4F5C\u4E3A\u5B9E\u9A8C\u9644\u4EF6\u4FDD\u5B58\u3002");
    });
    function draw() {
      if (!frame) return;
      canvas.width = imageCanvas.width;
      canvas.height = imageCanvas.height;
      context.drawImage(imageCanvas, 0, 0);
      for (const [box, color] of [[reference, "#10b981"], [sample, "#2563eb"], [plate, "#f97316"], [drag?.box, "#e11d48"]]) if (box) {
        context.strokeStyle = color;
        context.lineWidth = 3;
        context.strokeRect(box.x, box.y, box.w, box.h);
      }
      patches2.forEach((box, index) => {
        context.strokeStyle = "#a855f7";
        context.strokeRect(box.x, box.y, box.w, box.h);
        context.fillStyle = "#7e22ce";
        context.font = "14px sans-serif";
        context.fillText("P" + (index + 1), box.x, Math.max(14, box.y - 3));
      });
      if (corners.length) {
        context.strokeStyle = "#f97316";
        context.beginPath();
        corners.forEach((point2, index) => {
          if (index) context.lineTo(point2.x, point2.y);
          else context.moveTo(point2.x, point2.y);
        });
        if (corners.length === 4) context.closePath();
        context.stroke();
        corners.forEach((point2) => {
          context.fillStyle = "#f97316";
          context.fillRect(point2.x - 4, point2.y - 4, 8, 8);
        });
      }
      if (corners.length === 4) {
        try {
          const project = plateProjection(corners, canvas.width, canvas.height), [rowCount, columnCount] = element11("color-layout").value.split(",").map(Number);
          context.lineWidth = 1;
          for (const [count, horizontal] of [[rowCount, true], [columnCount, false]]) for (let index = 1; index < count; index++) {
            const start = horizontal ? project(0, index / count) : project(index / count, 0), end = horizontal ? project(1, index / count) : project(index / count, 1);
            context.beginPath();
            context.moveTo(start.x, start.y);
            context.lineTo(end.x, end.y);
            context.stroke();
          }
        } catch (error) {
          status(error.message);
        }
      }
    }
    const point = (event) => {
      const bounds = canvas.getBoundingClientRect();
      return { x: Math.max(0, Math.min(canvas.width, Math.round((event.clientX - bounds.left) * canvas.width / bounds.width))), y: Math.max(0, Math.min(canvas.height, Math.round((event.clientY - bounds.top) * canvas.height / bounds.height))) };
    };
    canvas.onpointerdown = (event) => {
      if (!frame || readOnly) return;
      if (watching) stop();
      const start = point(event);
      drag = { start, box: null };
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = (event) => {
      if (!drag) return;
      const end = point(event);
      drag.box = { x: Math.min(drag.start.x, end.x), y: Math.min(drag.start.y, end.y), w: Math.abs(drag.start.x - end.x), h: Math.abs(drag.start.y - end.y) };
      draw();
    };
    canvas.onpointerup = async () => {
      if (!drag) return;
      const { box, start } = drag;
      drag = null;
      if (readOnly) return;
      if (mode === "corner") {
        if (corners.length < 4) corners.push(start);
        draw();
        element11("color-mode").textContent = corners.length === 4 ? "\u56DB\u89D2\u5DF2\u9009\uFF0C\u8BF7\u6838\u5BF9\u5B54\u677F\u7C7B\u578B\u5E76\u8BBE\u5B9A\u57FA\u51C6\u3002" : "\u7EE7\u7EED\u70B9\u51FB\uFF1A" + ["\u5DE6\u4E0A", "\u53F3\u4E0A", "\u53F3\u4E0B", "\u5DE6\u4E0B"][corners.length];
        return;
      }
      if (!validRect(box)) return;
      if (mode === "patch" && patches2.length >= 24) {
        status("\u6700\u591A 24 \u4E2A\u8272\u5361\u53C2\u8003\u5757\u3002");
        return;
      }
      if (rows2.length && !await confirmResultChange("\u66F4\u65B0\u6D4B\u91CF\u533A\u57DF", "\u91CD\u65B0\u6846\u9009\u4F1A\u6E05\u7A7A\u672C\u9875\u7ED3\u679C\u3002\u9700\u8981\u4FDD\u7559\u65F6\u53EF\u5148\u5BFC\u51FA\u3002")) {
        draw();
        return;
      }
      stop();
      base = null;
      rows2 = [];
      dirty = false;
      if (mode === "reference") reference = box;
      else if (mode === "sample") sample = box;
      else if (mode === "patch") patches2.push(box);
      else {
        plate = box;
        corners = [];
      }
      render();
      draw();
      status("\u533A\u57DF\u5DF2\u66F4\u65B0\uFF1B\u8BF7\u91CD\u65B0\u8BBE\u4E3A\u57FA\u51C6\u3002");
    };
    for (const value of ["reference", "sample", "plate"]) element11("color-" + value).onclick = () => {
      mode = value;
      element11("color-mode").textContent = "\u8BF7\u5728\u753B\u9762\u62D6\u52A8\u6846\u9009\uFF1A" + { reference: "\u4E2D\u6027\u7070\u53C2\u8003\u5361", sample: "\u6837\u54C1\u533A\u57DF", plate: "\u6574\u5757 96 \u5B54\u677F\uFF08\u6A2A\u5411 12 \u5217\u3001\u7EB5\u5411 8 \u884C\uFF09" }[value];
    };
    function region(box) {
      if (!validRect(box) || box.x + box.w > imageCanvas.width || box.y + box.h > imageCanvas.height) throw new Error("\u6240\u9009\u533A\u57DF\u65E0\u6548\u6216\u753B\u9762\u5C3A\u5BF8\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6846\u9009\u3002");
      const pixels = imageContext.getImageData(box.x, box.y, box.w, box.h).data, totals = [0, 0, 0];
      let clipped = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        for (let channel = 0; channel < 3; channel++) totals[channel] += pixels[index + channel];
        if (pixels[index] >= 250 || pixels[index + 1] >= 250 || pixels[index + 2] >= 250) clipped++;
      }
      return { rgb: totals.map((value) => value / (pixels.length / 4)), clipped: clipped / (pixels.length / 4) };
    }
    function cells() {
      if (!plate && corners.length === 0) return [];
      if (corners.length && corners.length !== 4) throw new Error("\u8BF7\u5B8C\u6210\u56DB\u89D2\u5B9A\u4F4D\u3002");
      const selected = corners.length ? corners : [{ x: plate.x, y: plate.y }, { x: plate.x + plate.w - 1, y: plate.y }, { x: plate.x + plate.w - 1, y: plate.y + plate.h - 1 }, { x: plate.x, y: plate.y + plate.h - 1 }];
      const [rowCount, columnCount] = element11("color-layout").value.split(",").map(Number);
      return projectedWells(imageCanvas.width, imageCanvas.height, imageContext.getImageData(0, 0, imageCanvas.width, imageCanvas.height).data, selected, rowCount, columnCount);
    }
    function measure(isBaseline) {
      if (readOnly) throw new Error("\u6765\u6E90\u7ED3\u679C\u53EA\u8BFB\uFF1B\u8BF7\u5148\u6E05\u7A7A\u518D\u5F00\u59CB\u65B0\u6D4B\u91CF\u3002");
      const method = element11("color-method").value;
      if (!frame || !sample || method === "gray" && !reference) throw new Error("\u8BF7\u5148\u53D6\u753B\u9762\u5E76\u6846\u9009\u6837\u54C1\u53CA\u7070\u5361\u3002");
      if (!isBaseline && rows2.length >= 200) throw new Error("\u5DF2\u8FBE\u5230 200 \u4E2A\u65F6\u95F4\u70B9\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u5F00\u59CB\u65B0\u89C2\u5BDF\u3002");
      if (!isBaseline && rows2.at(-1)?.time === frame.time) throw new Error("\u5F53\u524D\u753B\u9762\u5DF2\u8BB0\u5F55\uFF0C\u8BF7\u5148\u83B7\u53D6\u65B0\u753B\u9762\u3002");
      const currentSample = region(sample), currentPatches = patches2.map(region);
      if (method === "matrix" && currentPatches.length < 6) throw new Error("\u77E9\u9635\u6CD5\u9700\u8981\u81F3\u5C11 6 \u4E2A\u4E0D\u540C\u989C\u8272\u7684\u56FA\u5B9A\u53C2\u8003\u5757\u3002");
      const currentReference = reference ? region(reference) : { rgb: [0, 1, 2].map((channel) => currentPatches.reduce((sum, item) => sum + item.rgb[channel], 0) / currentPatches.length), clipped: 0 };
      if ([currentSample, currentReference, ...currentPatches].some((item) => item.clipped > 0.02)) throw new Error("\u53C2\u8003\u6216\u6837\u54C1\u533A\u57DF\u9AD8\u4EAE\u9971\u548C\u8D85\u8FC7 2%\uFF0C\u8BF7\u8C03\u6574\u5149\u7167\u548C\u4F4D\u7F6E\u3002");
      const wells = cells();
      if (wells.some((well) => well.clipped > 0.02)) throw new Error("\u90E8\u5206\u5B54\u4F4D\u9AD8\u4EAE\u9971\u548C\u8D85\u8FC7 2%\uFF0C\u8BF7\u8C03\u6574\u5149\u7167\u3002");
      const proposed = isBaseline ? { reference: currentReference.rgb, sample: currentSample.rgb, patches: currentPatches.map((item) => item.rgb), method, layout: element11("color-layout").value, width: imageCanvas.width, height: imageCanvas.height, entryId: getEntryId() } : base;
      if (!proposed) throw new Error("\u8BF7\u5148\u8BBE\u7F6E\u57FA\u51C6\u3002");
      if (proposed.entryId !== getEntryId()) throw new Error("\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u7ED3\u679C\u3002");
      if (proposed.width !== imageCanvas.width || proposed.height !== imageCanvas.height || proposed.method !== method || proposed.layout !== element11("color-layout").value) throw new Error("\u8BBE\u7F6E\u6216\u5C3A\u5BF8\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u8BBE\u5B9A\u57FA\u51C6\u3002");
      const fit = method === "matrix" ? fitColorMatrix(currentPatches.map((item) => item.rgb), proposed.patches) : null;
      const correct = (rgb2) => fit ? applyColorMatrix(rgb2, fit.matrix) : correctColor(rgb2, currentReference.rgb, proposed.reference);
      const corrected = correct(currentSample.rgb);
      if (corrected.clipped) throw new Error("\u6821\u6B63\u540E\u7684\u6837\u54C1\u989C\u8272\u8D85\u51FA\u8303\u56F4\uFF0C\u8BF7\u8C03\u6574\u5149\u7167\u3002");
      const correctedWells = wells.map((well) => {
        const result = correct(well.rgb);
        if (result.clipped) throw new Error("\u5B54\u4F4D\u6821\u6B63\u989C\u8272\u8D85\u51FA\u8303\u56F4\uFF0C\u8BF7\u8C03\u6574\u5149\u7167\u3002");
        return { ...well, corrected: result.rgb };
      });
      const record = { time: frame.time, raw: deltaE(rgbLab(proposed.sample), rgbLab(currentSample.rgb)), adjusted: deltaE(rgbLab(proposed.sample), rgbLab(corrected.rgb)), reference: currentReference.rgb, sample: currentSample.rgb, corrected: corrected.rgb, patches: currentPatches.map((item) => item.rgb), residual: fit?.residual || 0, wells: correctedWells };
      if (isBaseline) {
        base = proposed;
        rows2 = [];
      }
      rows2.push(record);
      dirty = true;
      render({ preserveSelection: !isBaseline });
      status("\u5DF2\u8BB0\u5F55 " + rows2.length + "/200 \u4E2A\u65F6\u95F4\u70B9\u3002" + (fit ? "\u8272\u5361\u5E73\u5747\u62DF\u5408\u8272\u5DEE " + fit.residual.toFixed(2) + "\uFF08\u4E0D\u662F\u72EC\u7ACB\u7CBE\u5EA6\u9A8C\u8BC1\uFF09\u3002" : "") + " \u8BF7\u6838\u5BF9\u6837\u54C1\u4E0E\u53C2\u8003\u5757\u4F4D\u7F6E\uFF0C\u5B8C\u6210\u540E\u5BFC\u51FA\u6216\u4FDD\u5B58\u9644\u4EF6\u3002");
    }
    function availability() {
      const capture = getCapture(), connected = capture && !capture.source.closed && capture.expiresAt > Date.now(), busy = watching || Boolean(pending);
      for (const key2 of ["color-baseline", "color-record", "color-start", "color-frame", "color-file", "color-reference", "color-sample", "color-plate", "color-patch", "color-corners", "color-method", "color-layout", "color-clear-plate", "color-undo-patch"]) element11(key2).disabled = readOnly || busy;
      element11("color-frame").disabled = readOnly || busy || !connected;
      element11("color-baseline").disabled = readOnly || busy || !frame || !sample || (element11("color-method").value === "gray" ? !reference : patches2.length < 6);
      element11("color-record").disabled = readOnly || busy || !base || !frame || rows2.at(-1)?.time === frame.time;
      element11("color-start").disabled = readOnly || busy || !base || !connected;
      element11("color-stop").disabled = !busy;
      for (const key2 of ["color-export", "color-json", "color-save-data"]) element11(key2).disabled = !rows2.length;
      summaryButton.disabled = !rows2.length;
    }
    function renderPlot(preserveSelection) {
      plot2.replaceChildren();
      plot2.hidden = !rows2.length;
      element11("color-chart-empty").hidden = Boolean(rows2.length);
      const svg = (parent, tag3, attributes, text2) => {
        const node7 = document.createElementNS("http://www.w3.org/2000/svg", tag3);
        for (const [key2, value] of Object.entries(attributes)) node7.setAttribute(key2, value);
        if (text2) node7.textContent = text2;
        parent.append(node7);
        return node7;
      };
      if (rows2.length) {
        const maximum2 = Math.max(1, ...rows2.flatMap((row) => [row.raw, row.adjusted]));
        const start = Date.parse(rows2[0].time);
        const duration = Math.max(1, Date.parse(rows2.at(-1).time) - start);
        const x = (row) => 45 + (Date.parse(row.time) - start) * 530 / duration;
        const y = (value) => 155 - value / maximum2 * 125;
        svg(plot2, "text", { x: 3, y: 15 }, "\u0394E\u2080\u2080 " + maximum2.toFixed(1));
        svg(plot2, "text", { x: 3, y: 160 }, "0");
        svg(plot2, "text", { x: 480, y: 178 }, "\u91C7\u96C6\u65F6\u95F4 \u2192");
        svg(plot2, "line", { x1: 45, y1: 155, x2: 575, y2: 155, class: "color-chart-axis" });
        for (const { key: key2, mark } of series) {
          const points = rows2.map((row) => `${x(row)},${y(row[key2])}`).join(" ");
          svg(plot2, "polyline", { points, "data-mark": mark });
        }
        for (const row of rows2) {
          const reading = `${row.time} \xB7 \u539F\u59CB \u0394E\u2080\u2080 ${row.raw.toFixed(2)} \xB7 \u6821\u6B63 \u0394E\u2080\u2080 ${row.adjusted.toFixed(2)}`;
          const point2 = svg(plot2, "g", { "data-chart-reading": reading });
          for (const { key: key2, mark } of series) svg(point2, "circle", { cx: x(row), cy: y(row[key2]), r: key2 === "raw" ? 4 : 2.5, "data-mark": mark });
        }
      }
      inspection.refresh({ preserveSelection });
    }
    function render({ preserveSelection = false } = {}) {
      renderPlot(preserveSelection);
      element11("color-log").replaceChildren(...rows2.slice().reverse().map((row) => {
        const item = document.createElement("p");
        item.textContent = `${row.time} \xB7 \u539F\u59CB \u0394E00 ${row.raw.toFixed(2)} \xB7 \u6821\u6B63 \u0394E00 ${row.adjusted.toFixed(2)}`;
        return item;
      }));
      const target = element11("color-plate-result");
      target.replaceChildren();
      const wells = rows2.at(-1)?.wells || [];
      if (wells.length) {
        const table3 = document.createElement("table");
        table3.setAttribute("aria-label", "\u5B54\u677F\u6821\u6B63\u989C\u8272");
        for (const rowLabel of [...new Set(wells.map((well) => well.label[0]))]) {
          const line = document.createElement("tr");
          for (const well of wells.filter((well2) => well2.label[0] === rowLabel)) {
            const cell = document.createElement("td");
            cell.textContent = well.label;
            cell.title = "\u6821\u6B63 RGB " + well.corrected.map(Math.round).join(", ");
            cell.style.backgroundColor = "rgb(" + well.corrected.map(Math.round).join(",") + ")";
            cell.style.color = well.corrected.reduce((sum, value) => sum + value, 0) < 380 ? "white" : "black";
            cell.style.padding = "8px";
            line.append(cell);
          }
          table3.append(line);
        }
        target.append(table3);
      }
      for (const key2 of ["color-baseline", "color-record", "color-start", "color-frame", "color-file", "color-reference", "color-sample", "color-plate", "color-patch", "color-corners", "color-method", "color-layout", "color-clear-plate", "color-undo-patch"]) element11(key2).disabled = readOnly;
      element11("color-plate").textContent = "\u6846\u9009 " + element11("color-layout").value.split(",").map(Number).reduce((product, value) => product * value, 1) + " \u5B54\u677F";
      availability();
    }
    async function setImage(blob, time, expectedGeneration = generation) {
      if (readOnly) throw new Error("\u6765\u6E90\u7ED3\u679C\u53EA\u8BFB\uFF0C\u8BF7\u5148\u6E05\u7A7A\u3002");
      const serial = ++imageGeneration, bitmap = await createImageBitmap(blob);
      try {
        if (serial !== imageGeneration || expectedGeneration !== generation) throw new Error("\u53D6\u5E27\u5DF2\u505C\u6B62\uFF0C\u672A\u5E94\u7528\u8FDF\u5230\u753B\u9762\u3002");
        if (bitmap.width * bitmap.height > 32e6) throw new Error("\u56FE\u7247\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\u3002");
        const ratio = Math.min(1, 960 / bitmap.width, 720 / bitmap.height), width = Math.round(bitmap.width * ratio), height = Math.round(bitmap.height * ratio);
        if (frame && (width !== imageCanvas.width || height !== imageCanvas.height)) {
          if (rows2.length) throw new Error("\u753B\u9762\u5C3A\u5BF8\u53D8\u5316\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u7ED3\u679C\u3002");
          base = null;
          reference = null;
          sample = null;
          plate = null;
          patches2 = [];
          corners = [];
          render();
        }
        imageCanvas.width = width;
        imageCanvas.height = height;
        imageContext.drawImage(bitmap, 0, 0, width, height);
        frame = { time };
        draw();
      } finally {
        bitmap.close();
      }
    }
    function requestFrame() {
      const capture = getCapture();
      if (!capture || capture.source.closed || capture.expiresAt <= Date.now()) throw new Error("\u8BF7\u5148\u6253\u5F00\u5E76\u8FDE\u63A5\u672C\u673A\u773C\u955C\u91C7\u96C6\u7A97\u53E3\u3002");
      if (sourceNonce && sourceNonce !== capture.nonce && base) throw new Error("\u91C7\u96C6\u7A97\u53E3\u5DF2\u5207\u6362\uFF0C\u8BF7\u6E05\u7A7A\u7ED3\u679C\u540E\u91CD\u65B0\u8BBE\u5B9A\u57FA\u51C6\u3002");
      sourceNonce = capture.nonce;
      const requestId = crypto.randomUUID().replaceAll("-", "");
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending = null;
          reject(new Error("\u53D6\u5E27\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u76F4\u64AD\u3002"));
        }, 8e3);
        pending = { id: requestId, resolve: (message) => {
          clearTimeout(timeout);
          pending = null;
          resolve(message);
        }, reject: (error) => {
          clearTimeout(timeout);
          pending = null;
          reject(error);
        } };
        capture.source.postMessage({ protocol: captureProtocol, nonce: capture.nonce, type: "request-observation", requestId, epoch }, capture.origin);
      });
    }
    async function acquire() {
      if (pending) throw new Error("\u6B63\u5728\u7B49\u5F85\u4E0A\u4E00\u5E27\u3002");
      const current = generation, message = await requestFrame();
      if (current !== generation) throw new Error("\u91C7\u96C6\u5DF2\u505C\u6B62\u3002");
      await setImage(new Blob([message.image], { type: "image/jpeg" }), message.capturedAt);
    }
    function stop(message = "\u5468\u671F\u53D6\u5E27\u5DF2\u505C\u6B62\u3002") {
      watching = false;
      generation++;
      clearTimeout(timer);
      if (pending) {
        pending.reject(new Error("\u53D6\u5E27\u5DF2\u505C\u6B62\u3002"));
        pending = null;
      }
      status(message);
      availability();
    }
    async function tick(current) {
      try {
        await acquire();
        if (!watching || current !== generation) return;
        measure(false);
        timer = setTimeout(() => void tick(current), Number(element11("color-interval").value) * 1e3);
      } catch (error) {
        if (current === generation) stop("\u5468\u671F\u53D6\u5E27\u5DF2\u505C\u6B62\uFF1A" + error.message);
      } finally {
        availability();
      }
    }
    element11("color-frame").onclick = () => notify2(async () => {
      await acquire();
      status("\u5DF2\u83B7\u53D6\u753B\u9762\u3002\u786E\u8BA4\u53C2\u8003\u5361\u3001\u6837\u54C1\u4F4D\u7F6E\u540E\u8BBE\u7F6E\u57FA\u51C6\u6216\u8BB0\u5F55\u3002");
    });
    element11("color-file").onchange = () => notify2(async () => {
      const file = element11("color-file").files[0];
      if (!file) return;
      if (watching || pending) stop();
      if (file.size > 20 * 1048576) throw new Error("\u8BF7\u9009\u62E9 20 MB \u4EE5\u5185\u7684\u56FE\u7247\u3002");
      await setImage(file, (/* @__PURE__ */ new Date()).toISOString());
      element11("color-file").value = "";
      status("\u5DF2\u8F7D\u5165\u672C\u673A\u56FE\u7247\uFF0C\u62CD\u6444\u65F6\u95F4\u672A\u9A8C\u8BC1\u3002");
    });
    element11("color-baseline").onclick = () => notify2(async () => {
      if (rows2.length && !await confirmResultChange("\u91CD\u65B0\u8BBE\u5B9A\u57FA\u51C6", "\u65B0\u57FA\u51C6\u4F1A\u6E05\u7A7A\u672C\u9875\u5DF2\u6709\u7ED3\u679C\u3002\u9700\u8981\u4FDD\u7559\u65F6\u53EF\u5148\u5BFC\u51FA\u3002")) return;
      measure(true);
    });
    element11("color-record").onclick = () => notify2(() => {
      if (rows2.at(-1)?.time === frame?.time) throw new Error("\u5F53\u524D\u753B\u9762\u5DF2\u8BB0\u5F55\uFF0C\u8BF7\u5148\u83B7\u53D6\u65B0\u753B\u9762\u3002");
      measure(false);
    });
    element11("color-start").onclick = () => notify2(() => {
      if (!base) throw new Error("\u8BF7\u5148\u8BBE\u7F6E\u57FA\u51C6\u3002");
      if (watching) return;
      watching = true;
      generation++;
      void tick(generation);
    });
    element11("color-stop").onclick = () => stop();
    element11("color-reset").onclick = () => notify2(async () => {
      if (dirty && !await confirmResultChange("\u6E05\u7A7A\u663E\u8272\u7ED3\u679C", "\u786E\u8BA4\u540E\u5C06\u6E05\u9664\u672C\u9875\u672A\u5BFC\u51FA\u7684\u663E\u8272\u6570\u636E\u3002")) return;
      stop();
      imageGeneration++;
      base = null;
      rows2 = [];
      reference = null;
      sample = null;
      plate = null;
      patches2 = [];
      corners = [];
      sourceNonce = null;
      dirty = false;
      readOnly = false;
      epoch = crypto.randomUUID().replaceAll("-", "");
      render();
      draw();
      status("\u5DF2\u6E05\u7A7A\uFF0C\u53EF\u4EE5\u9009\u62E9\u65B0\u753B\u9762\u5E76\u5F00\u59CB\u6D4B\u91CF\u3002");
    });
    element11("color-export").onclick = () => notify2(() => {
      if (!rows2.length) throw new Error("\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u8BB0\u5F55\u3002");
      const escape = (value) => '"' + String(value).replaceAll('"', '""') + '"', lines = [["time", "raw_delta_e00", "corrected_delta_e00", "reference_rgb", "sample_rgb", "corrected_rgb", "well", "well_corrected_rgb"].join(",")];
      for (const row of rows2) {
        const wells = row.wells.length ? row.wells : [{ label: "", corrected: [] }];
        for (const well of wells) lines.push([row.time, row.raw, row.adjusted, row.reference.join("/"), row.sample.join("/"), row.corrected.join("/"), well.label, well.corrected.join("/")].map(escape).join(","));
      }
      const url = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" })), link = document.createElement("a");
      link.href = url;
      link.download = "\u955C\u6790-\u663E\u8272\u89C2\u5BDF.csv";
      link.click();
      dirty = false;
      setTimeout(() => URL.revokeObjectURL(url), 6e4);
    });
    summaryButton.onclick = () => notify2(async () => {
      if (!rows2.length || !base?.entryId) throw new Error("\u8BF7\u5148\u9009\u62E9\u5B9E\u9A8C\u5E76\u8BB0\u5F55\u6570\u636E\u3002");
      if (getEntryId() !== base.entryId) throw new Error("\u89C2\u5BDF\u5C5E\u4E8E\u539F\u76EE\u6807\u5B9E\u9A8C\uFF0C\u8BF7\u5207\u56DE\u540E\u4FDD\u5B58\u6216\u5BFC\u51FA CSV\u3002");
      const latest = rows2.at(-1), summary = ["\u3010\u663E\u8272\u89C2\u5BDF\u6458\u8981\uFF1A\u9700\u4EBA\u5DE5\u6838\u5BF9\u3011", (base.method === "matrix" ? "\u9996\u5E27\u591A\u8272\u5757\u77E9\u9635\u76F8\u5BF9\u6821\u6B63\u3002" : "\u9996\u5E27\u7070\u5361\u76F8\u5BF9\u6821\u6B63\u3002") + "\u56FE\u50CF\u989C\u8272\u53D8\u5316\u4E0D\u662F\u5438\u5149\u5EA6\u6216\u6D53\u5EA6\u3002" + (readOnly ? "\u8FD9\u662F\u5BFC\u5165\u7684\u6765\u6E90\u7ED3\u679C\u3002" : ""), `\u5171 ${rows2.length} \u4E2A\u65F6\u95F4\u70B9\uFF1B\u4EE5\u4E0B\u5217\u51FA\u6700\u8FD1 ${Math.min(rows2.length, 80)} \u4E2A\uFF0C\u5B8C\u6574\u6570\u636E\u8BF7\u53E6\u884C\u5BFC\u51FA CSV\u3002`, ...rows2.slice(-80).map((row) => `${row.time} \u539F\u59CB \u0394E00 ${row.raw.toFixed(2)}\uFF1B\u6821\u6B63 ${row.adjusted.toFixed(2)}`), `\u672B\u5E27\u5B54\u677F\uFF1A${latest.wells.length ? latest.wells.length + " \u4E2A\u624B\u52A8\u6846\u9009\u5B54\u4F4D" : "\u672A\u9009\u62E9"}`, "\u533A\u57DF\u4F4D\u7F6E\u9700\u4EBA\u5DE5\u6838\u5BF9\uFF1B\u7070\u5361\u6821\u6B63\u4E0D\u4FDD\u8BC1\u6D88\u9664\u5149\u7167\u548C\u538B\u7F29\u8BEF\u5DEE\u3002"].join("\n");
      await queue({ kind: "text", entryId: base.entryId, id: crypto.randomUUID(), source: "\u663E\u8272\u89C2\u5BDF\u6458\u8981\uFF08\u5F85\u4EBA\u5DE5\u590D\u6838\uFF09", capturedAt: (/* @__PURE__ */ new Date()).toISOString(), text: summary, reviewed: false });
      status("\u6458\u8981\u5DF2\u8FDB\u5165\u4E0A\u65B9\u5F85\u4FDD\u5B58\u533A\uFF1B\u9700\u4EBA\u5DE5\u6838\u5BF9\u540E\u786E\u8BA4\u5199\u5165\u3002");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && watching) stop("\u9875\u9762\u8F6C\u5165\u540E\u53F0\uFF0C\u5468\u671F\u53D6\u5E27\u5DF2\u505C\u6B62\u3002");
    });
    window.addEventListener("hashchange", () => {
      if (watching && !location.hash.startsWith("#glasses")) stop("\u79BB\u5F00\u91C7\u96C6\u9875\uFF0C\u5468\u671F\u53D6\u5E27\u5DF2\u505C\u6B62\u3002");
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    render();
    return { connected: availability, hasUnsaved: () => dirty, receive(message) {
      if (!pending || message.requestId !== pending.id) return;
      if (message.type === "observation-unavailable") pending.reject(new Error(message.reason));
      else pending.resolve(message);
    }, disconnect() {
      if (watching || pending) stop("\u91C7\u96C6\u7A97\u53E3\u5DF2\u5173\u95ED\uFF0C\u5468\u671F\u53D6\u5E27\u5DF2\u505C\u6B62\u3002");
    }, reset() {
      stop();
      imageGeneration++;
      base = null;
      rows2 = [];
      reference = null;
      sample = null;
      plate = null;
      patches2 = [];
      corners = [];
      readOnly = false;
      frame = null;
      sourceNonce = null;
      dirty = false;
      context.clearRect(0, 0, canvas.width, canvas.height);
      imageContext.clearRect(0, 0, imageCanvas.width, imageCanvas.height);
      render();
    } };
  }

  // web/capture-drafts.mjs
  var schema = "colorlens-capture-draft-1";
  var maximum = 32 * 1048576;
  var identity = (value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  var identifier = (value) => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
  var ensure3 = (value, message) => {
    if (!value) throw new Error(message);
  };
  var hash = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (value) => value.toString(16).padStart(2, "0")).join("");
  var date = (value) => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
  var scopeOK = (scope) => identity(scope?.account) && identity(scope?.entryId);
  function captureImageType(bytes) {
    return bytes[0] === 255 && bytes[1] === 216 ? "image/jpeg" : bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10" ? "image/png" : new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP" ? "image/webp" : null;
  }
  function itemCopy(item, entryId) {
    ensure3(item && identifier(item.id) && item.entryId === entryId && ["text", "image", "file"].includes(item.kind), "\u8349\u7A3F\u9879\u76EE\u7F16\u53F7\u6216\u76EE\u6807\u5B9E\u9A8C\u65E0\u6548\u3002");
    ensure3(typeof item.source === "string" && item.source.length <= 200 && date(item.capturedAt) && (!item.recordedAt || date(item.recordedAt)), "\u8349\u7A3F\u6765\u6E90\u6216\u65F6\u95F4\u65E0\u6548\u3002");
    const result = { id: item.id, entryId, kind: item.kind, source: item.source, capturedAt: item.capturedAt, ...item.recordedAt ? { recordedAt: item.recordedAt } : {} };
    if (item.receiptHash) {
      ensure3(/^[a-f0-9]{64}$/.test(item.receiptHash), "\u8349\u7A3F\u5185\u5BB9\u7F16\u53F7\u65E0\u6548\u3002");
      result.receiptHash = item.receiptHash;
    }
    if (item.kind === "text") {
      ensure3(typeof item.text === "string" && item.text.length <= 12e3, "\u8349\u7A3F\u6587\u5B57\u8D85\u8FC7\u9650\u5236\u3002");
      result.text = item.text;
    } else {
      ensure3(item.bytes instanceof Uint8Array && item.bytes.length > 0 && item.bytes.length <= 20 * 1048576, "\u8349\u7A3F\u9644\u4EF6\u5927\u5C0F\u65E0\u6548\u3002");
      ensure3(typeof item.filename === "string" && item.filename.length > 0 && item.filename.length <= 255 && !/[\\/\x00-\x1f]/.test(item.filename), "\u8349\u7A3F\u9644\u4EF6\u540D\u65E0\u6548\u3002");
      let valid2 = item.kind === "image" ? captureImageType(item.bytes) : /\.zip$/i.test(item.filename) && item.bytes[0] === 80 && item.bytes[1] === 75;
      if (item.kind === "file" && /\.json$/i.test(item.filename)) {
        try {
          const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(item.bytes));
          valid2 = value !== null && typeof value === "object";
        } catch {
          valid2 = false;
        }
      }
      ensure3(valid2, "\u8349\u7A3F\u9644\u4EF6\u7C7B\u578B\u65E0\u6548\u3002");
      result.filename = item.filename;
      result.bytes = new Uint8Array(item.bytes);
      if (item.uploadId) {
        ensure3(identity(item.uploadId), "\u8349\u7A3F\u9644\u4EF6\u7F16\u53F7\u65E0\u6548\u3002");
        result.uploadId = item.uploadId;
      }
    }
    return result;
  }
  async function snapshotCaptureDraft(items, scope, id) {
    ensure3(scopeOK(scope) && identifier(id), "\u672C\u673A\u8349\u7A3F\u5F52\u5C5E\u65E0\u6548\u3002");
    ensure3(Array.isArray(items) && items.length <= 10, "\u672C\u673A\u5F85\u4FDD\u5B58\u533A\u6700\u591A 10 \u9879\u3002");
    ensure3(items.reduce((total, item) => total + (item?.bytes instanceof Uint8Array ? item.bytes.length : 0) + (typeof item?.text === "string" ? item.text.length * 3 : 0), 0) <= maximum, "\u672C\u673A\u5F85\u4FDD\u5B58\u533A\u8D85\u8FC7 32 MB\u3002");
    const copies = items.map((item) => itemCopy(item, scope.entryId));
    ensure3(new Set(copies.map((item) => item.id)).size === copies.length, "\u8349\u7A3F\u5305\u542B\u91CD\u590D\u91C7\u96C6\u7F16\u53F7\u3002");
    const size = copies.reduce((total, item) => total + (item.bytes?.length || 0) + (item.text?.length || 0) * 3, 0);
    ensure3(size <= maximum, "\u672C\u673A\u5F85\u4FDD\u5B58\u533A\u8D85\u8FC7 32 MB\u3002");
    for (const item of copies) if (item.bytes) item.bytesHash = await hash(item.bytes);
    const payloadHash = await hash(new TextEncoder().encode(JSON.stringify({ id, account: scope.account, entryId: scope.entryId, items: copies.map(({ bytes, ...item }) => item) })));
    return { schema, id, account: scope.account, entryId: scope.entryId, entryTitle: String(scope.entryTitle || "").slice(0, 200), updatedAt: (/* @__PURE__ */ new Date()).toISOString(), size, payloadHash, items: copies };
  }
  async function restoreCaptureDraft(record, scope) {
    ensure3(scopeOK(scope) && record?.schema === schema && record.account === scope.account && record.entryId === scope.entryId && identifier(record.id) && date(record.updatedAt), "\u672C\u673A\u8349\u7A3F\u4E0D\u5C5E\u4E8E\u5F53\u524D\u8D26\u53F7\u548C\u5B9E\u9A8C\uFF0C\u6216\u683C\u5F0F\u65E0\u6548\u3002");
    const result = await snapshotCaptureDraft(record.items, scope, record.id);
    ensure3(result.size === record.size, "\u672C\u673A\u8349\u7A3F\u5927\u5C0F\u6821\u9A8C\u5931\u8D25\u3002");
    ensure3(result.payloadHash === record.payloadHash, "\u672C\u673A\u8349\u7A3F\u6587\u5B57\u6216\u5143\u6570\u636E\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u4FDD\u7559\u526F\u672C\u68C0\u67E5\u3002");
    for (let index = 0; index < result.items.length; index++) if (result.items[index].bytes) ensure3(result.items[index].bytesHash === record.items[index].bytesHash, "\u672C\u673A\u8349\u7A3F\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u4FDD\u7559\u526F\u672C\u68C0\u67E5\u3002");
    return result.items.map(({ bytesHash, ...item }) => ({ ...item, reviewed: false }));
  }
  function database() {
    return new Promise((resolve, reject) => {
      const opened = indexedDB.open("colorlens-capture-drafts-v1", 1);
      opened.onupgradeneeded = () => opened.result.createObjectStore("drafts", { keyPath: ["account", "entryId", "id"] });
      opened.onsuccess = () => resolve(opened.result);
      opened.onerror = () => reject(new Error("\u6D4F\u89C8\u5668\u672A\u5141\u8BB8\u672C\u673A\u8349\u7A3F\u5B58\u50A8\uFF0C\u5185\u5BB9\u4ECD\u5728\u5F53\u524D\u9875\u9762\u3002"));
      opened.onblocked = () => reject(new Error("\u672C\u673A\u8349\u7A3F\u5E93\u6B63\u5728\u88AB\u5176\u4ED6\u7A97\u53E3\u4F7F\u7528\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002"));
    });
  }
  async function transaction(mode, operation) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const tx = mode === "readwrite" ? db.transaction("drafts", mode, { durability: "strict" }) : db.transaction("drafts", mode), store = tx.objectStore("drafts");
        let value, error;
        tx.oncomplete = () => resolve(value);
        tx.onerror = tx.onabort = () => reject(error || new Error("\u672C\u673A\u6682\u5B58\u5931\u8D25\u6216\u7A7A\u95F4\u4E0D\u8DB3\uFF1B\u5185\u5BB9\u4ECD\u5728\u5F53\u524D\u9875\u9762\uFF0C\u8BF7\u52FF\u76F4\u63A5\u5173\u95ED\u3002"));
        try {
          operation(store, tx, (result) => {
            value = result;
          }, (reason) => {
            error = new Error(reason);
            tx.abort();
          });
        } catch (reason) {
          error = reason;
          tx.abort();
        }
      });
    } finally {
      db.close();
    }
  }
  var key = (scope, id) => [scope.account, scope.entryId, id];
  var captureDraftStore = {
    async write(record) {
      return transaction("readwrite", (store, tx, done, fail) => {
        let total = record.size, count = 1;
        const cursor = store.openCursor(IDBKeyRange.bound([record.account], [record.account, "\uFFFF"]));
        cursor.onsuccess = () => {
          try {
            const item = cursor.result;
            if (item) {
              const old = item.value;
              if (old.entryId !== record.entryId || old.id !== record.id) {
                total += Number.isFinite(old.size) ? old.size : maximum;
                count++;
              }
              item.continue();
            } else if (total > 64 * 1048576 || count > 20) fail("\u672C\u673A\u8349\u7A3F\u8FBE\u5230 64 MB \u6216 20 \u4EFD\uFF0C\u8BF7\u5148\u6062\u590D\u6216\u660E\u786E\u5220\u9664\u4E0D\u9700\u8981\u7684\u526F\u672C\uFF1B\u5F53\u524D\u5185\u5BB9\u4ECD\u5728\u9875\u9762\u3002");
            else store.put(record);
          } catch {
            fail("\u672C\u673A\u6682\u5B58\u5931\u8D25\u6216\u7A7A\u95F4\u4E0D\u8DB3\uFF1B\u5185\u5BB9\u4ECD\u5728\u5F53\u524D\u9875\u9762\uFF0C\u8BF7\u52FF\u76F4\u63A5\u5173\u95ED\u3002");
          }
        };
      });
    },
    async list(scope) {
      ensure3(scopeOK(scope), "\u8BF7\u9009\u62E9\u5F53\u524D\u8D26\u53F7\u7684\u76EE\u6807\u5B9E\u9A8C\u3002");
      return transaction("readonly", (store, tx, done) => {
        const rows2 = [], request2 = store.openCursor(IDBKeyRange.bound(key(scope, ""), key(scope, "\uFFFF")));
        request2.onsuccess = () => {
          const cursor = request2.result;
          if (cursor) {
            const value = cursor.value;
            rows2.push({ id: value.id, updatedAt: value.updatedAt, payloadHash: value.payloadHash, size: value.size, count: value.items?.length || 0 });
            cursor.continue();
          } else done(rows2.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))));
        };
      });
    },
    async read(scope, id) {
      ensure3(scopeOK(scope) && identifier(id), "\u8349\u7A3F\u7F16\u53F7\u65E0\u6548\u3002");
      return transaction("readonly", (store, tx, done) => {
        store.get(key(scope, id)).onsuccess = (event) => done(event.target.result || null);
      });
    },
    async remove(scope, id, expected) {
      ensure3(scopeOK(scope) && identifier(id), "\u8349\u7A3F\u7F16\u53F7\u65E0\u6548\u3002");
      return transaction("readwrite", (store, tx, done, fail) => {
        store.get(key(scope, id)).onsuccess = (event) => {
          const old = event.target.result;
          if (expected && old && (old.updatedAt !== expected.updatedAt || old.payloadHash !== expected.payloadHash)) {
            fail("\u53E6\u4E00\u7A97\u53E3\u5DF2\u7ECF\u66F4\u65B0\u8FD9\u4EFD\u8349\u7A3F\uFF0C\u672A\u5220\u9664\uFF1B\u8BF7\u5237\u65B0\u5217\u8868\u3002");
            return;
          }
          store.delete(key(scope, id));
        };
      });
    }
  };
  function mountCaptureDrafts({ root, anchor = null, destination = "\u5F85\u4FDD\u5B58\u533A", getScope, getItems, restoreItems, validateTarget }) {
    const section = document.createElement("details");
    section.className = "panel";
    section.id = "capture-draft-protection";
    section.innerHTML = '<summary>\u672C\u673A\u8349\u7A3F\u4FDD\u62A4\u4E0E\u6062\u590D</summary><label><input id="capture-draft-enabled" type="checkbox">\u5141\u8BB8\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u6682\u5B58\u672C\u8D26\u53F7\u7684\u91C7\u96C6\u5F85\u4FDD\u5B58\u5185\u5BB9\uFF08\u542B\u539F\u56FE\u548C\u6587\u5B57\uFF09\uFF0C\u7528\u4E8E\u5F02\u5E38\u9000\u51FA\u540E\u6062\u590D\u3002</label><p class="cloud-status">\u4EC5\u5B58\u8FD9\u53F0\u7535\u8111\u7684\u5F53\u524D\u6D4F\u89C8\u5668\uFF0C\u4E0D\u7B49\u4E8E\u5DF2\u5199\u5165\u5B9E\u9A8C\uFF0C\u4E5F\u4E0D\u662F\u4E91\u7AEF\u5907\u4EFD\u3002\u672C\u673A Windows \u7528\u6237\u53EF\u8BBF\u95EE\u6D4F\u89C8\u5668\u8D44\u6599\uFF1B\u516C\u7528\u7535\u8111\u8BF7\u81EA\u884C\u51B3\u5B9A\u662F\u5426\u5F00\u542F\u3002</p><div class="cloud-actions"><button id="capture-draft-save" class="button secondary" data-optic="write">\u7ACB\u5373\u6682\u5B58 / \u91CD\u8BD5</button><button id="capture-draft-list" class="button secondary">\u67E5\u627E\u672C\u5B9E\u9A8C\u7684\u672C\u673A\u8349\u7A3F</button></div><p id="capture-draft-status" class="cloud-status" role="status" aria-live="polite"></p><div id="capture-draft-records"></div>';
    (anchor || root.querySelector("#capture-pending")).before(section);
    const element11 = (id) => section.querySelector("#" + id), enabled = element11("capture-draft-enabled"), status = element11("capture-draft-status");
    let row = crypto.randomUUID(), scopeKey = "", revision = 0, timer, writing = Promise.resolve(), loading = false;
    const preference = (account) => "colorlens-capture-draft-consent:" + account;
    const say = (text2) => {
      status.textContent = text2;
    };
    const usable = () => scopeOK(getScope());
    function controls() {
      enabled.disabled = !usable();
      element11("capture-draft-save").disabled = !enabled.checked || !usable();
      element11("capture-draft-list").disabled = !usable() || loading;
    }
    function scopeChanged() {
      const scope = getScope(), next = (scope?.account || "") + ":" + (scope?.entryId || "");
      if (next !== scopeKey) {
        scopeKey = next;
        revision++;
        clearTimeout(timer);
        row = crypto.randomUUID();
        element11("capture-draft-records").replaceChildren();
        try {
          enabled.checked = localStorage.getItem(preference(scope?.account)) === "yes";
        } catch {
          enabled.checked = false;
        }
        say(enabled.checked ? "\u672C\u673A\u8349\u7A3F\u4FDD\u62A4\u5DF2\u5F00\u542F\uFF0C\u63A5\u6536\u548C\u7F16\u8F91\u540E\u4F1A\u6682\u5B58\u3002" : "\u672C\u673A\u8349\u7A3F\u4FDD\u62A4\u5C1A\u672A\u5F00\u542F\uFF0C\u5F85\u4FDD\u5B58\u5185\u5BB9\u4EC5\u5728\u5F53\u524D\u9875\u9762\u3002");
      }
      controls();
    }
    async function flush() {
      clearTimeout(timer);
      scopeChanged();
      if (!enabled.checked || !usable()) return;
      const scope = { ...getScope() }, items = getItems().map((item) => ({ ...item, bytes: item.bytes ? new Uint8Array(item.bytes) : void 0 })), identifier2 = row, serial = revision;
      say(items.length ? "\u6B63\u5728\u6682\u5B58\u672C\u673A\u8349\u7A3F\u2026" : "\u6B63\u5728\u6E05\u7406\u672C\u7A97\u53E3\u5DF2\u5904\u7406\u7684\u6682\u5B58\u526F\u672C\u2026");
      const next = writing.catch(() => {
      }).then(async () => {
        if (items.length) await captureDraftStore.write(await snapshotCaptureDraft(items, scope, identifier2));
        else await captureDraftStore.remove(scope, identifier2);
        if (serial === revision) say(items.length ? "\u5DF2\u6682\u5B58 " + items.length + " \u9879\u5230\u672C\u6D4F\u89C8\u5668\uFF1B\u4ECD\u672A\u5199\u5165\u5B9E\u9A8C\u3002" : "\u672C\u7A97\u53E3\u5F85\u4FDD\u5B58\u5185\u5BB9\u5DF2\u5904\u7406\uFF0C\u672C\u673A\u6682\u5B58\u526F\u672C\u5DF2\u6E05\u7406\u3002");
      });
      writing = next;
      try {
        await next;
      } catch (error) {
        if (serial === revision) {
          section.open = true;
          say(error.message);
        }
        throw error;
      }
    }
    function changed() {
      scopeChanged();
      revision++;
      clearTimeout(timer);
      if (!enabled.checked) return;
      say("\u5185\u5BB9\u5DF2\u53D8\u5316\uFF0C\u7B49\u5F85\u672C\u673A\u6682\u5B58\uFF1B\u6B64\u65F6\u5173\u95ED\u4ECD\u53EF\u80FD\u4E22\u5931\u6700\u65B0\u4FEE\u6539\u3002");
      timer = setTimeout(() => void flush().catch(() => {
      }), 350);
    }
    enabled.onchange = () => {
      revision++;
      try {
        localStorage.setItem(preference(getScope()?.account), enabled.checked ? "yes" : "no");
      } catch {
      }
      controls();
      if (enabled.checked) void flush().catch(() => {
      });
      else {
        clearTimeout(timer);
        say("\u5DF2\u5173\u95ED\u540E\u7EED\u81EA\u52A8\u6682\u5B58\uFF1B\u5DF2\u6709\u526F\u672C\u4ECD\u4FDD\u7559\uFF0C\u53EF\u5728\u5217\u8868\u4E2D\u660E\u786E\u5220\u9664\u3002");
      }
    };
    element11("capture-draft-save").onclick = () => void flush().catch(() => {
    });
    async function list() {
      scopeChanged();
      if (!usable()) return;
      const scope = { ...getScope() }, serial = revision;
      loading = true;
      controls();
      try {
        await validateTarget(scope.entryId);
        const rows2 = await captureDraftStore.list(scope);
        if (scopeKey !== scope.account + ":" + scope.entryId) return;
        const container = element11("capture-draft-records");
        container.replaceChildren();
        for (const item of rows2) {
          const card = document.createElement("article");
          card.className = "panel";
          const label = document.createElement("p");
          label.textContent = new Date(item.updatedAt).toLocaleString() + " \xB7 " + item.count + " \u9879 \xB7 " + Math.ceil(item.size / 1024) + " KB" + (item.id === row ? " \xB7 \u672C\u7A97\u53E3\u5F53\u524D\u6682\u5B58" : "");
          const restore = document.createElement("button");
          restore.className = "button secondary";
          restore.textContent = "\u6062\u590D\u5230" + destination;
          restore.disabled = item.id === row && getItems().length > 0;
          const remove = document.createElement("button");
          remove.className = "button secondary";
          remove.textContent = "\u5220\u9664\u6B64\u672C\u673A\u526F\u672C";
          restore.onclick = () => void (async () => {
            if (restore.disabled) return;
            restore.disabled = true;
            try {
              if (getItems().length) throw new Error("\u8BF7\u5148\u5904\u7406\u672C\u7A97\u53E3\u5DF2\u6709\u5185\u5BB9\uFF0C\u518D\u6062\u590D\u5176\u4ED6\u526F\u672C\u3002");
              await validateTarget(scope.entryId);
              const record = await captureDraftStore.read(scope, item.id);
              if (!record) throw new Error("\u8FD9\u4EFD\u672C\u673A\u8349\u7A3F\u5DF2\u6E05\u7406\u6216\u88AB\u5176\u4ED6\u7A97\u53E3\u5220\u9664\uFF0C\u8BF7\u5237\u65B0\u5217\u8868\u3002");
              const items = await restoreCaptureDraft(record, scope);
              if (getScope()?.account !== scope.account || getScope()?.entryId !== scope.entryId || getItems().length) throw new Error("\u76EE\u6807\u5B9E\u9A8C\u6216\u7A97\u53E3\u5185\u5BB9\u5DF2\u53D8\u5316\uFF0C\u672A\u6062\u590D\u3002");
              const notice = await restoreItems(items);
              say(notice || "\u5DF2\u6062\u590D " + items.length + " \u9879\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u540E\u786E\u8BA4\u4FDD\u5B58\u3002\u539F\u6682\u5B58\u526F\u672C\u4ECD\u4FDD\u7559\uFF0C\u53EF\u5728\u4FDD\u5B58\u540E\u5220\u9664\u3002");
            } catch (error) {
              say(error.message);
            } finally {
              restore.disabled = item.id === row && getItems().length > 0;
            }
          })();
          remove.onclick = () => void (async () => {
            try {
              if (item.id === row && getItems().length) throw new Error("\u8FD9\u662F\u5F53\u524D\u7A97\u53E3\u7684\u4FDD\u62A4\u526F\u672C\uFF0C\u8BF7\u5148\u5904\u7406\u8FD9\u4E9B\u5185\u5BB9\u3002");
              if (!await window.ColorLensConfirmAction("\u5220\u9664\u672C\u673A\u6682\u5B58\u526F\u672C", "\u8FD9\u4EFD\u526F\u672C\u5C06\u4ECE\u6B64\u6D4F\u89C8\u5668\u79FB\u9664\u3002\u5B9E\u9A8C\u53CA\u9644\u4EF6\u4ECD\u53EF\u4ECE\u5B9E\u9A8C\u8BB0\u5F55\u67E5\u770B\u3002", { invoker: remove })) return;
              if (scopeKey !== scope.account + ":" + scope.entryId || item.id === row && getItems().length) return;
              await captureDraftStore.remove(scope, item.id, { updatedAt: item.updatedAt, payloadHash: item.payloadHash });
              await list();
            } catch (error) {
              say(error.message);
            }
          })();
          card.append(label, restore, remove);
          container.append(card);
        }
        say(rows2.length ? "\u627E\u5230 " + rows2.length + " \u4EFD\u672C\u673A\u526F\u672C\u3002\u6062\u590D\u540E\u4ECD\u9700\u786E\u8BA4\u5199\u5165\u5B9E\u9A8C\uFF1B\u5176\u4ED6\u6D3B\u52A8\u7A97\u53E3\u4E5F\u53EF\u80FD\u6B63\u5728\u4F7F\u7528\u5176\u526F\u672C\u3002" : "\u5F53\u524D\u8D26\u53F7\u7684\u672C\u5B9E\u9A8C\u6CA1\u6709\u672C\u673A\u6682\u5B58\u526F\u672C\u3002");
      } catch (error) {
        if (serial === revision) say(error.message);
      } finally {
        loading = false;
        controls();
      }
    }
    element11("capture-draft-list").onclick = () => void list();
    scopeChanged();
    return { changed, flush, scopeChanged, enabled: () => enabled.checked };
  }

  // web/notebook-video-history.mjs
  function mountNotebookVideoHistory({ getEntry, getAccount, getOrigin, getAppearance, onStatus }) {
    const toolbar = document.querySelector(".note-toolbar");
    const button5 = document.createElement("button");
    button5.type = "button";
    button5.id = "note-local-videos";
    button5.className = "button secondary";
    button5.textContent = "\u56DE\u770B\u672C\u673A\u5F55\u50CF";
    toolbar.prepend(button5);
    const status = document.createElement("p");
    status.className = "cloud-status";
    status.setAttribute("role", "status");
    status.hidden = true;
    toolbar.closest(".editor-heading").after(status);
    const report = (text2) => {
      status.hidden = !text2;
      status.textContent = text2;
      onStatus?.(text2);
    };
    let viewer = null;
    function close() {
      const previous = viewer;
      viewer = null;
      if (!previous) return;
      clearTimeout(previous.startup);
      clearInterval(previous.renewal);
      clearInterval(previous.watch);
      if (!previous.source.closed) previous.source.close();
    }
    const current = (active) => viewer === active && !active.source.closed && getAccount() === active.account;
    const send = (active, data) => active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, ...data }, active.origin);
    async function authorise(active) {
      try {
        const issued = await request("/api/capture/ticket", { id: active.entryId, nonce: active.nonce, purpose: "history" }, { signal: AbortSignal.timeout(8e3) });
        if (!current(active)) return;
        if (issued.purpose !== "history" || issued.user_id !== active.account || issued.entry_id !== active.entryId) throw new Error("\u5F55\u50CF\u6388\u6743\u4E0E\u5F53\u524D\u8D26\u53F7\u6216\u5B9E\u9A8C\u4E0D\u5339\u914D\u3002");
        active.expiresAt = issued.expires_at;
        send(active, { type: "authorise", ticket: issued.ticket });
      } catch (error) {
        if (!current(active)) return;
        clearInterval(active.renewal);
        active.disconnected = true;
        const message = String(error.message || "\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002").slice(0, 300);
        send(active, { type: "authorise-error", message });
        report(message);
      }
    }
    function open(preferred) {
      try {
        const entry = preferred || getEntry(), account = getAccount();
        if (!entry || !account) throw new Error("\u8BF7\u5148\u6253\u5F00\u81EA\u5DF1\u7684\u5B9E\u9A8C\u7B14\u8BB0\u3002");
        if (entry.deleted) throw new Error("\u8BF7\u5148\u6062\u590D\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\u7684\u5B9E\u9A8C\u3002");
        const origin = getOrigin();
        if (viewer && current(viewer) && !viewer.disconnected && viewer.entryId === entry.id && viewer.origin === origin) {
          viewer.source.focus();
          return;
        }
        close();
        const source = window.open("about:blank", "_blank", "popup,width=1040,height=850");
        if (!source) throw new Error("\u6253\u5F00\u5F55\u50CF\u9700\u8981\u5141\u8BB8\u955C\u6790\u5F39\u51FA\u672C\u673A\u7A97\u53E3\u3002");
        const active = { source, origin, account, entryId: entry.id, nonce: captureNonce(), expiresAt: Date.now() + 6e5 };
        viewer = active;
        const target = new URL("/video-history.html", origin);
        target.searchParams.set("parent", location.origin);
        target.searchParams.set("appearance", getAppearance());
        target.hash = active.nonce;
        report("\u6B63\u5728\u6253\u5F00\u672C\u673A\u5F55\u50CF\u2026");
        source.location = target.href;
        active.startup = setTimeout(() => {
          if (!current(active)) return;
          close();
          report("\u672A\u8FDE\u63A5 Windows \u52A9\u624B\u3002\u8BF7\u542F\u52A8\u652F\u6301\u5F55\u50CF\u56DE\u770B\u7684\u52A9\u624B\u540E\u91CD\u8BD5\u3002");
        }, 8500);
        active.watch = setInterval(() => {
          if (viewer === active && (!current(active) || Date.now() >= active.expiresAt)) close();
        }, 1e3);
      } catch (error) {
        report(error.message);
      }
    }
    button5.onclick = () => open();
    window.addEventListener("message", (event) => {
      const active = viewer;
      if (!active || !current(active) || !["ready", "connection-status"].includes(event.data?.type)) return;
      const message = captureMessage(event, active);
      if (message?.type === "ready" && !active.ready) {
        active.ready = true;
        clearTimeout(active.startup);
        report("");
        void authorise(active);
        active.renewal = setInterval(() => {
          if (current(active) && !active.disconnected) void authorise(active);
        }, 24e4);
      }
      if (message?.type === "connection-status" && message.phase === "disconnected") {
        active.disconnected = true;
        clearInterval(active.renewal);
      }
    });
    window.addEventListener("pagehide", close);
    return { open, close, shareAppearance() {
      if (viewer && current(viewer) && viewer.ready) send(viewer, { type: "appearance", theme: getAppearance() });
    } };
  }

  // web/capture-console-preview.mjs
  function mountCapturePreview({ page, button: button5, status, getSession, onFrame }) {
    let enabled = false, pending = null, timer, url = null, generation = 0;
    function ready2() {
      const session = getSession();
      return !page.hidden && !document.hidden && session?.phase === "live" && !session.source.closed;
    }
    function clearFrame() {
      if (url) URL.revokeObjectURL(url);
      url = null;
      onFrame(null);
    }
    function render() {
      button5.disabled = !ready2();
      button5.textContent = enabled ? "\u5173\u95ED\u7F51\u9875\u9884\u89C8" : "\u6253\u5F00\u7F51\u9875\u9884\u89C8";
      button5.setAttribute("aria-pressed", String(enabled));
    }
    function stop(message = "\u7F51\u9875\u9884\u89C8\u5DF2\u5173\u95ED\u3002") {
      const wasEnabled = enabled;
      generation++;
      enabled = false;
      clearTimeout(timer);
      pending = null;
      page.removeAttribute("data-preview-waiting");
      clearFrame();
      if (wasEnabled) status.textContent = message;
      render();
    }
    function requestPreview() {
      if (!enabled || !ready2()) return stop("\u7F51\u9875\u9884\u89C8\u5DF2\u6682\u505C\u3002");
      const session = getSession(), id = captureNonce().slice(0, 32);
      pending = { id, session, generation };
      page.toggleAttribute("data-preview-waiting", url === null);
      session.source.postMessage({ protocol: captureProtocol, nonce: session.nonce, type: "request-preview", requestId: id }, session.origin);
      timer = setTimeout(() => stop("\u7F51\u9875\u9884\u89C8\u6682\u672A\u6536\u5230\u753B\u9762\u3002\u4ECD\u53EF\u5728\u7535\u8111\u52A9\u624B\u67E5\u770B\u76F4\u64AD\u3002"), 4500);
    }
    button5.onclick = () => {
      if (enabled) return stop();
      if (!ready2()) return;
      enabled = true;
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u76F4\u64AD\u753B\u9762\u2026";
      render();
      requestPreview();
    };
    function update() {
      if (enabled && !ready2()) stop("\u7F51\u9875\u9884\u89C8\u5DF2\u6682\u505C\u3002");
      else render();
    }
    document.addEventListener("visibilitychange", update);
    new MutationObserver(update).observe(page, { attributes: true, attributeFilter: ["hidden"] });
    window.addEventListener("pagehide", () => stop());
    render();
    async function receive(message, session) {
      if (!["preview-frame", "preview-unavailable"].includes(message.type)) return false;
      if (pending?.id !== message.requestId || pending.session !== session || !enabled) return true;
      const request2 = pending;
      pending = null;
      clearTimeout(timer);
      page.removeAttribute("data-preview-waiting");
      if (!ready2()) {
        stop("\u7F51\u9875\u9884\u89C8\u5DF2\u6682\u505C\u3002");
        return true;
      }
      if (message.type === "preview-unavailable") {
        clearFrame();
        status.textContent = message.reason;
      } else {
        try {
          const blob = new Blob([message.image], { type: "image/jpeg" }), bitmap = await createImageBitmap(blob);
          const valid2 = bitmap.width === message.width && bitmap.height === message.height;
          bitmap.close();
          if (request2.generation !== generation || !enabled || !ready2() || getSession() !== request2.session) return true;
          if (!valid2) throw new Error("\u7F51\u9875\u9884\u89C8\u753B\u9762\u5C3A\u5BF8\u5F02\u5E38\uFF0C\u7B49\u5F85\u4E0B\u4E00\u5E27\u3002");
          const next = URL.createObjectURL(blob);
          if (url) URL.revokeObjectURL(url);
          url = next;
          onFrame({ url });
          status.textContent = "\u4F4E\u5E27\u7387\u5B9E\u65F6\u9884\u89C8 \xB7 \u4EC5\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u663E\u793A\u3002";
        } catch (error) {
          if (request2.generation !== generation || !enabled || !ready2() || getSession() !== request2.session) return true;
          clearFrame();
          status.textContent = error.message;
        }
      }
      timer = setTimeout(requestPreview, 1100);
      return true;
    }
    return { receive, update, stop };
  }

  // web/glasses.mjs
  async function readCaptureBitmap(blob) {
    try {
      return await createImageBitmap(blob);
    } catch {
      throw new Error("\u56FE\u7247\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u53EF\u80FD\u6587\u4EF6\u635F\u574F\u6216\u683C\u5F0F\u4E0D\u53D7\u6D4F\u89C8\u5668\u652F\u6301\u3002\u8BF7\u9009\u62E9\u5176\u4ED6\u539F\u56FE\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8\u3002");
    }
  }
  function mountGlasses() {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/glasses.css";
    document.head.append(stylesheet);
    const guidanceStyle = document.createElement("link");
    guidanceStyle.rel = "stylesheet";
    guidanceStyle.href = "/guidance.css";
    document.head.append(guidanceStyle);
    const page = document.createElement("section");
    page.id = "glasses-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.innerHTML = '<div class="dialog-header"><div><div class="eyebrow">GLASSES / FIRST-PERSON LAB NOTES</div><h1>\u773C\u955C\u5B9E\u9A8C\u8BB0\u5F55</h1></div><a class="button secondary" href="#notebook">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="dialog-description">\u65E0\u7EBF\u76F4\u64AD\u5728\u672C\u673A\u7A97\u53E3\u67E5\u770B\u3002\u53EA\u6709\u4F60\u786E\u8BA4\u7684\u622A\u56FE\u3001\u539F\u56FE\u6216\u8F6C\u5199\u6587\u5B57\u624D\u5199\u5165\u5F53\u524D\u8D26\u53F7\u7684\u5B9E\u9A8C\u8BB0\u5F55\uFF0C\u4E0D\u6301\u7EED\u5F55\u50CF\u3001\u4E0D\u81EA\u52A8\u53D1\u9001 AI\u3002</p><section class="panel capture-entry-panel"><h2>1. \u9009\u62E9\u76EE\u6807\u5B9E\u9A8C</h2><div class="cloud-actions"><label>\u641C\u7D22\u53EF\u7F16\u8F91\u5B9E\u9A8C<input id="capture-search" type="search" maxlength="200"></label><button id="capture-search-button" class="button secondary" data-optic="find">\u641C\u7D22 / \u5237\u65B0</button></div><label>\u5F53\u524D\u8D26\u53F7\u7684\u8349\u7A3F\u5B9E\u9A8C<select id="capture-entry" disabled></select></label><div class="cloud-actions"><button id="capture-prev" class="button secondary" disabled data-optic="back">\u4E0A\u4E00\u9875</button><button id="capture-next" class="button secondary" disabled data-optic="next">\u4E0B\u4E00\u9875</button></div><p id="capture-target-status" class="cloud-status" role="status"></p><label>Windows \u672C\u673A\u52A9\u624B\u5730\u5740<input id="capture-helper" value="http://127.0.0.1:49186" autocomplete="off" spellcheck="false"></label><div class="cloud-actions"><button id="capture-open" class="button primary" disabled data-optic="camera">2. \u6253\u5F00\u672C\u673A\u91C7\u96C6\u7A97\u53E3</button><button id="capture-import" class="button secondary" disabled data-optic="import">\u5BFC\u5165\u5B98\u65B9 App \u5BFC\u51FA\u7684\u539F\u56FE</button><button id="capture-ai" class="button secondary" disabled data-optic="graph">\u672C\u5B9E\u9A8C\u7684\u6587\u5B57 / \u56FE\u7247 AI</button></div><input id="capture-files" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden><p id="capture-connection" class="cloud-status" role="status" aria-live="polite">\u8BF7\u5148\u542F\u52A8 Windows \u63A5\u6536\u52A9\u624B\uFF1B\u672C\u9875\u4E0D\u4F1A\u76F4\u63A5\u8BBF\u95EE\u6216\u626B\u63CF\u5C40\u57DF\u7F51\u8BBE\u5907\u3002</p><p class="cloud-warning">\u89C6\u9891\u622A\u56FE\u4E0D\u662F\u539F\u751F\u9AD8\u6E05\u7167\u7247\uFF1B\u7167\u7247\u5BFC\u5165\u4FDD\u7559\u539F\u6587\u4EF6\uFF0C\u4E0D\u4EE3\u8868\u8BBE\u5907\u81EA\u52A8\u540C\u6B65\u3002\u591A\u5F20\u5173\u952E\u5E27\u53EF\u5728 AI \u52A9\u624B\u4E2D\u660E\u786E\u9009\u62E9\uFF0C\u4E0D\u662F\u6301\u7EED\u89C6\u9891\u4E0A\u4F20\u3002\u97F3\u9891\u8F6C\u5199\u5728\u672C\u673A\u7A97\u53E3\u5904\u7406\uFF0C\u6587\u5B57\u4ECD\u9700\u4EBA\u5DE5\u6838\u5BF9\u3002</p></section><section class="capture-review-section"><div class="cloud-actions"><h2>3. \u786E\u8BA4\u540E\u63D2\u5165\u6B63\u6587</h2><button id="capture-discard-all" class="button secondary" disabled>\u4E22\u5F03\u5168\u90E8\u5F85\u4FDD\u5B58\u5185\u5BB9</button></div><p id="capture-pending-status" role="status" aria-live="polite">\u5C1A\u65E0\u5F85\u4FDD\u5B58\u5185\u5BB9\u3002</p><div id="capture-pending" class="capture-review-grid"></div></section>';
    const captureLayout = document.createElement("div");
    page.querySelector(".dialog-description").textContent = "\u901A\u8FC7\u5C40\u57DF\u7F51\u63A5\u6536\u5C0F\u7C73 AI \u773C\u955C\u753B\u9762\u3002\u9009\u597D\u5B9E\u9A8C\u540E\uFF0C\u53EF\u5728\u7535\u8111\u5DE5\u4F5C\u53F0\u8FDE\u63A5\u773C\u955C\u3001\u5F55\u50CF\u548C\u56DE\u770B\u3002";
    const phoneStatus = document.createElement("p");
    phoneStatus.className = "cloud-status";
    phoneStatus.setAttribute("role", "status");
    phoneStatus.hidden = true;
    page.querySelector("#capture-connection").after(phoneStatus);
    const helperLabel = page.querySelector("#capture-helper").closest("label");
    const previewHelper = document.querySelector('meta[name="colorlens-preview-helper"]')?.content;
    if (previewHelper && location.hostname === "127.0.0.1") page.querySelector("#capture-helper").value = captureOrigin(previewHelper);
    const helperSettings = document.createElement("details");
    helperSettings.className = "capture-helper-settings";
    const helperTitle = document.createElement("summary");
    helperTitle.textContent = "\u8FDE\u63A5\u8BBE\u7F6E\u4E0E\u624B\u52A8\u8FDE\u63A5";
    helperLabel.before(helperSettings);
    helperSettings.append(helperTitle, helperLabel);
    const openHelper = page.querySelector("#capture-open");
    openHelper.textContent = "\u624B\u52A8\u6253\u5F00\u7535\u8111\u52A9\u624B";
    openHelper.className = "button secondary";
    helperSettings.append(openHelper);
    const connect = document.createElement("button");
    connect.type = "button";
    connect.id = "capture-connect";
    connect.dataset.optic = "camera";
    connect.className = "button secondary";
    connect.textContent = "\u4EC5\u67E5\u770B\u753B\u9762";
    connect.disabled = true;
    helperSettings.before(connect);
    const record = document.createElement("button");
    record.type = "button";
    record.id = "capture-record";
    record.dataset.optic = "camera";
    record.className = "button primary";
    record.textContent = "\u5F00\u59CB\u5B9E\u9A8C\u91C7\u96C6";
    record.disabled = true;
    connect.before(record);
    const createEntry = document.createElement("button");
    createEntry.type = "button";
    createEntry.id = "capture-create-entry";
    createEntry.dataset.optic = "create";
    createEntry.className = "button secondary";
    createEntry.textContent = "\u65B0\u5EFA\u5B9E\u9A8C\u8BB0\u5F55";
    createEntry.hidden = true;
    connect.before(createEntry);
    const searchInput = page.querySelector("#capture-search");
    const searchRow = searchInput.closest(".cloud-actions");
    const searchSettings = document.createElement("details");
    const searchTitle = document.createElement("summary");
    searchTitle.textContent = "\u67E5\u627E\u5176\u4ED6\u5B9E\u9A8C";
    searchSettings.className = "capture-helper-settings";
    searchRow.before(searchSettings);
    searchSettings.append(searchTitle, searchRow);
    searchSettings.insertAdjacentHTML("afterend", `<div id="capture-list-feedback" hidden>
    <p id="capture-list-status" class="cloud-status" role="status"></p>
    <button id="capture-list-action" type="button" class="button secondary" data-optic="sync" hidden></button>
  </div>`);
    page.querySelector(".capture-entry-panel .cloud-warning").textContent = "\u5F55\u50CF\u7559\u5728\u8FD0\u884C\u52A9\u624B\u7684\u7535\u8111\u3002\u56DE\u5230\u540C\u4E00\u5B9E\u9A8C\u53EF\u67E5\u770B\u672C\u673A\u5F55\u50CF\uFF1B\u622A\u56FE\u548C\u8F6C\u5199\u7531\u4F60\u786E\u8BA4\u540E\u5199\u5165\u5B9E\u9A8C\u8BB0\u5F55\u3002";
    page.querySelector("#capture-connection").textContent = "\u9009\u597D\u5B9E\u9A8C\u540E\u70B9\u300C\u5F00\u59CB\u5B9E\u9A8C\u91C7\u96C6\u300D\u3002\u6536\u5230\u76F4\u64AD\u753B\u9762\u540E\u5F00\u59CB\u5F55\u50CF\uFF0C\u9ED8\u8BA4\u53EA\u5F55\u753B\u9762\u3002";
    captureLayout.className = "capture-layout";
    const entryPanel = page.querySelector(".capture-entry-panel");
    entryPanel.querySelector("h2").textContent = "\u8FDE\u63A5\u4E0E\u5B9E\u9A8C";
    entryPanel.querySelector("#capture-import").textContent = "\u5BFC\u5165\u773C\u955C\u7167\u7247";
    entryPanel.querySelector("#capture-ai").textContent = "\u7528 AI \u590D\u6838\u672C\u5B9E\u9A8C";
    entryPanel.before(captureLayout);
    captureLayout.insertAdjacentHTML("beforeend", `<section class="capture-observation" aria-labelledby="capture-observation-title">
    <div class="capture-observation-heading"><h2 id="capture-observation-title">\u91C7\u96C6\u753B\u9762</h2><span id="capture-device-state" data-phase="idle">\u5C1A\u672A\u8FDE\u63A5</span></div>
    <div class="capture-observation-stage"><p id="capture-observation-empty">\u8FDE\u63A5\u773C\u955C\u540E\u53EF\u5728\u8FD9\u91CC\u6253\u5F00\u7F51\u9875\u9884\u89C8</p><img id="capture-observation-image" alt="\u5F53\u524D\u91C7\u96C6\u753B\u9762" hidden></div>
    <div class="capture-console-controls"><span id="capture-observation-source">\u7B49\u5F85\u91C7\u96C6</span><button type="button" class="button secondary" id="capture-live-preview" aria-pressed="false" data-optic="image">\u6253\u5F00\u7F51\u9875\u9884\u89C8</button></div>
    <p id="capture-preview-feedback" role="status"></p>
    <section class="capture-strip" aria-labelledby="capture-strip-title">
      <div class="capture-console-controls"><h3 id="capture-strip-title">\u91C7\u96C6\u8BB0\u5F55</h3><button type="button" class="text-button" id="capture-local-videos" disabled data-optic="play">\u56DE\u770B\u672C\u673A\u5F55\u50CF</button></div>
      <div id="capture-thumbnails" class="capture-thumbnails"></div>
      <p id="capture-video-status" class="cloud-status" role="status" hidden></p>
    </section>
  </section>`);
    captureLayout.prepend(entryPanel);
    page.querySelector("#capture-pending-status").insertAdjacentHTML(
      "afterend",
      '<div class="capture-save-feedback" id="capture-save-feedback" hidden><span id="capture-save-progress-text" role="status"></span><progress id="capture-save-progress" aria-label="\u5B9E\u9A8C\u9644\u4EF6\u4E0A\u4F20\u8FDB\u5EA6"></progress></div>'
    );
    document.querySelector("main").append(page);
    const navigation = document.createElement("button");
    navigation.id = "nav-glasses";
    navigation.className = "nav-button";
    navigation.dataset.view = "glasses";
    navigation.textContent = "\u773C\u955C\u91C7\u96C6";
    document.getElementById("nav-ai").after(navigation);
    const mobile = document.createElement("button");
    mobile.dataset.view = "glasses";
    mobile.textContent = "\u773C\u955C\u91C7\u96C6";
    const mobileNav = document.querySelector(".mobile-nav");
    mobileNav.insertBefore(mobile, mobileNav.children[1] || null);
    navigation.textContent = "\u773C\u955C\u5B9E\u9A8C\u8BB0\u5F55";
    mobile.textContent = "\u773C\u955C\u8BB0\u5F55";
    const toolbar = document.createElement("button");
    toolbar.id = "note-glasses";
    toolbar.dataset.optic = "camera";
    toolbar.className = "button secondary";
    toolbar.textContent = "\u773C\u955C\u91C7\u96C6 / \u539F\u56FE";
    document.querySelector(".note-toolbar").prepend(toolbar);
    const element11 = (identifier2) => page.querySelector("#" + identifier2), pending = [];
    let selected = null, account = null, session = null, offset = 0, sequence = 0, renewal = null, watcher = null, saving = false;
    let liveFrame = null, selectedPreview = null, saveProgress = null;
    let closingCapture = null;
    const previewController = mountCapturePreview({
      page,
      button: element11("capture-live-preview"),
      status: element11("capture-preview-feedback"),
      getSession: () => session,
      onFrame(frame) {
        liveFrame = frame;
        renderObservation();
      }
    });
    const connectedCapture = () => session?.phase === "disconnected" ? null : session;
    const guidance = mountGuidance({ root: page, getEntryId: () => selected?.id, getCapture: connectedCapture, queue });
    window.ColorLensGuidance = guidance;
    const guideLink = document.createElement("button");
    guideLink.type = "button";
    guideLink.className = "button secondary capture-guide-link";
    guideLink.textContent = "\u8BBE\u7F6E\u76F4\u64AD\u6307\u5BFC";
    page.querySelector("#capture-ai").after(guideLink);
    const focusGuidance = () => {
      const heading = page.querySelector("#guidance-panel h2");
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    };
    guideLink.onclick = focusGuidance;
    const colorTrend = mountColorTrend({ root: page, getCapture: connectedCapture, getEntryId: () => selected?.id, queue });
    const openColor = document.createElement("button");
    openColor.className = "button secondary";
    openColor.textContent = "\u663E\u8272\u590D\u6838";
    page.querySelector("#capture-ai").after(openColor);
    openColor.onclick = () => page.querySelector("#color-trend").scrollIntoView({ block: "start" });
    const notify2 = (text2) => {
      element11("capture-connection").textContent = text2;
    };
    const safe3 = (operation) => Promise.resolve().then(operation).catch((error) => notify2(error.message));
    const appearance = () => document.documentElement.dataset.workbenchTheme === "dark" ? "dark" : "light";
    const videoHistory = mountNotebookVideoHistory({
      getEntry: () => window.ColorLensNotebook.getEntry(),
      getAccount: () => account,
      getOrigin: () => captureOrigin(element11("capture-helper").value.trim()),
      getAppearance: appearance,
      onStatus(text2) {
        const status = element11("capture-video-status");
        status.hidden = !text2;
        status.textContent = text2;
      }
    });
    element11("capture-local-videos").onclick = () => {
      if (selected) videoHistory.open(selected);
    };
    function showConnection(phase) {
      const indicator = element11("capture-device-state");
      indicator.dataset.phase = phase;
      indicator.textContent = { idle: "\u5C1A\u672A\u8FDE\u63A5", opening: "\u6B63\u5728\u6253\u5F00\u52A9\u624B", ready: "\u52A9\u624B\u5DF2\u8FDE\u63A5", "choose-network": "\u5F85\u9009\u7F51\u7EDC", starting: "\u6B63\u5728\u542F\u52A8\u63A5\u6536", waiting: "\u7B49\u5F85\u773C\u955C\u76F4\u64AD", live: "\u773C\u955C\u76F4\u64AD\u4E2D", error: "\u8FDE\u63A5\u5F85\u5904\u7406", disconnected: "\u8FDE\u63A5\u5DF2\u65AD\u5F00" }[phase];
      previewController.update();
    }
    function shareAppearance(active) {
      if (active?.source && !active.source.closed) active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "appearance", theme: appearance() }, active.origin);
    }
    function armRecording(active) {
      if (!active.ready || !active.record || active.source.closed) return;
      active.record = false;
      active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "arm-recording" }, active.origin);
    }
    new MutationObserver(() => {
      shareAppearance(session);
      videoHistory.shareAppearance();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-workbench-theme"] });
    const drafts = mountCaptureDrafts({ root: page, getScope: () => ({ account, entryId: selected?.id, entryTitle: selected?.data.title }), getItems: () => pending, validateTarget: async (id) => {
      const entry = await request("/api/notebook/entry/" + id);
      if (entry.deleted || entry.data.status !== "draft") throw new Error("\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53EA\u8BFB\u6216\u5220\u9664\uFF0C\u8BF7\u5148\u6062\u590D\u4E3A\u8349\u7A3F\u3002");
    }, restoreItems: async (items) => {
      const owner = account, target = selected?.id, restored = [];
      try {
        for (const item of items) {
          if (item.kind === "image") {
            const blob = new Blob([item.bytes], { type: captureImageType(item.bytes) }), bitmap = await readCaptureBitmap(blob);
            const valid2 = bitmap.width * bitmap.height <= 32e6;
            bitmap.close();
            if (!valid2) throw new Error("\u8349\u7A3F\u539F\u56FE\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\uFF0C\u672A\u6062\u590D\u3002");
            restored.push({ ...item, url: URL.createObjectURL(blob) });
          } else restored.push(item);
        }
        if (owner !== account || target !== selected?.id || pending.length) throw new Error("\u8D26\u53F7\u3001\u76EE\u6807\u5B9E\u9A8C\u6216\u5F85\u4FDD\u5B58\u533A\u5DF2\u53D8\u5316\uFF0C\u672A\u6062\u590D\u3002");
        pending.push(...restored);
        render();
        drafts.changed();
        await drafts.flush();
      } catch (error) {
        for (const item of restored) if (item.url && !pending.includes(item)) URL.revokeObjectURL(item.url);
        throw error;
      }
    } });
    function disconnect(text2) {
      guidance.disconnect();
      colorTrend.disconnect();
      const closing = session;
      session = null;
      clearInterval(renewal);
      clearInterval(watcher);
      previewController.stop();
      showConnection(closing ? "disconnected" : "idle");
      phoneStatus.hidden = true;
      clearTimeout(closing?.connectionWait);
      connect.textContent = "\u4EC5\u67E5\u770B\u753B\u9762";
      record.textContent = "\u5F00\u59CB\u5B9E\u9A8C\u91C7\u96C6";
      if (closing?.source && !closing.source.closed) {
        if (!closing.ready) closing.source.close();
        else {
          let complete;
          const pending2 = { active: closing, done: new Promise((resolve) => {
            complete = resolve;
          }) };
          const watch = setInterval(() => {
            if (closing.source.closed) pending2.finish(true);
          }, 150);
          const timeout = setTimeout(() => pending2.finish(closing.source.closed), 18e3);
          pending2.finish = (confirmed) => {
            clearInterval(watch);
            clearTimeout(timeout);
            if (closingCapture === pending2) closingCapture = null;
            complete(confirmed);
          };
          closingCapture = pending2;
          closing.source.postMessage({ protocol: captureProtocol, nonce: closing.nonce, type: "parent-closing" }, closing.origin);
        }
      }
      if (text2) notify2(text2);
      return closingCapture?.done || Promise.resolve(true);
    }
    function remove(item) {
      const index = pending.indexOf(item);
      if (index >= 0) pending.splice(index, 1);
      if (item.url) URL.revokeObjectURL(item.url);
      render();
      drafts.changed();
    }
    function clear(preserve = false) {
      for (const item of pending) if (item.url) URL.revokeObjectURL(item.url);
      pending.length = 0;
      render();
      if (!preserve) drafts.changed();
    }
    function captureImages() {
      const saved = [];
      const imageMarker = /\[\[colorlens-image:([a-f0-9]{32})\]\]\r?\n([^\r\n]+)\r?\n\[镜析采集编号：[^\r\n]+\]/g;
      const byId = new Map((selected?.attachments || []).map((file) => [file.id, file]));
      const seen = /* @__PURE__ */ new Set();
      for (const [, id, description] of (selected?.data.body || "").matchAll(imageMarker)) {
        if (!byId.has(id) || seen.has(id)) continue;
        seen.add(id);
        saved.push({ id, url: "/api/notebook/preview/" + id, source: description.split(" \xB7 ").slice(0, 2).join(" \xB7 "), saved: true });
      }
      return [...pending.filter((item) => item.kind === "image").reverse(), ...saved.reverse().slice(0, 12)];
    }
    function renderObservation(images = liveFrame ? [] : captureImages()) {
      const preview = liveFrame || images.find((item) => item.id === selectedPreview) || images[0];
      const image = element11("capture-observation-image");
      if (preview && image.getAttribute("src") !== preview.url) image.src = preview.url;
      if (!preview) image.removeAttribute("src");
      image.hidden = !preview;
      element11("capture-observation-empty").hidden = Boolean(preview);
      element11("capture-observation-source").textContent = liveFrame ? "\u7F51\u9875\u76F4\u64AD\u9884\u89C8" : preview ? (preview.saved ? "\u5DF2\u4FDD\u5B58" : "\u5F85\u6838\u5BF9") + " \xB7 " + preview.source : "\u7B49\u5F85\u91C7\u96C6";
    }
    function renderThumbnails(images, incomingId) {
      const strip = element11("capture-thumbnails");
      const focused = document.activeElement?.dataset.captureThumbnail;
      strip.replaceChildren(...images.map((item) => {
        const button5 = document.createElement("button");
        button5.type = "button";
        button5.dataset.captureThumbnail = item.id;
        if (item.id === incomingId) button5.classList.add("capture-thumbnail-arrival");
        button5.setAttribute("aria-pressed", String(!liveFrame && (selectedPreview === item.id || !images.some((image2) => image2.id === selectedPreview) && images[0] === item)));
        const image = document.createElement("img");
        image.src = item.url;
        image.alt = item.source;
        image.loading = "lazy";
        const label = document.createElement("span");
        label.textContent = item.saved ? "\u5DF2\u4FDD\u5B58" : "\u5F85\u6838\u5BF9";
        button5.append(image, label);
        button5.onclick = () => {
          previewController.stop();
          selectedPreview = item.id;
          renderObservation(images);
          renderThumbnails(images);
        };
        return button5;
      }));
      if (!images.length) strip.textContent = "\u8BE5\u5B9E\u9A8C\u6682\u65E0\u5DF2\u56DE\u4F20\u6216\u4FDD\u5B58\u7684\u56FE\u7247";
      if (focused) [...strip.children].find((button5) => button5.dataset.captureThumbnail === focused)?.focus({ preventScroll: true });
    }
    function render(incomingId) {
      const images = captureImages();
      renderObservation(images);
      renderThumbnails(images, incomingId);
      element11("capture-local-videos").disabled = !selected;
      element11("capture-target-status").textContent = selected ? "\u5F53\u524D\u5199\u5165 \xB7 " + selected.data.title : "\u8BF7\u9009\u62E9\u53EF\u7F16\u8F91\u7684\u5B9E\u9A8C\u8BB0\u5F55\u3002";
      const list2 = element11("capture-pending");
      list2.replaceChildren();
      element11("capture-discard-all").disabled = !pending.length || saving;
      element11("capture-pending-status").textContent = pending.length ? `${pending.length} \u9879\u4ECD\u5F85\u786E\u8BA4\uFF0C\u5C1A\u672A\u5168\u90E8\u5199\u5165\u5B9E\u9A8C\u8BB0\u5F55\u3002${drafts.enabled() ? "\u672C\u673A\u6682\u5B58\u72B6\u6001\u89C1\u4E0B\u65B9\u8349\u7A3F\u4FDD\u62A4\u3002" : "\u4FDD\u5B58\u5931\u8D25\u4F1A\u4FDD\u7559\u672C\u9875\u5185\u5BB9\uFF0C\u8BF7\u52FF\u5237\u65B0\uFF1B\u53EF\u5F00\u542F\u672C\u673A\u8349\u7A3F\u4FDD\u62A4\u3002"}` : "\u5C1A\u65E0\u5F85\u4FDD\u5B58\u5185\u5BB9\u3002";
      element11("capture-entry").disabled = Boolean(pending.length) || !selected;
      for (const item of pending) {
        const card = document.createElement("article");
        card.className = "panel capture-review-card";
        const heading = document.createElement("h3");
        heading.textContent = item.source + " \xB7 \u5F85\u6838\u5BF9";
        const meta = document.createElement("p");
        meta.className = "cloud-status";
        meta.textContent = (item.recordedAt ? (item.kind === "image" ? "\u622A\u56FE\u91C7\u96C6\uFF1A" : "\u97F3\u8F68\u91C7\u6837\uFF1A") + new Date(item.recordedAt).toLocaleString("zh-CN") + " \xB7 \u4F20\u56DE\uFF1A" : "") + new Date(item.capturedAt).toLocaleString("zh-CN") + " \xB7 \u4EC5\u5F85\u4FDD\u5B58\u533A";
        card.append(heading, meta);
        if (item.kind === "image") {
          const image = document.createElement("img");
          image.src = item.url;
          image.alt = item.source;
          image.loading = "lazy";
          card.append(image);
        } else if (item.kind === "file") {
          const description = document.createElement("p");
          const group = captureArchivePart(item.filename);
          description.textContent = item.filename + " \xB7 " + Math.ceil(item.bytes.length / 1024) + " KB\uFF0C\u786E\u8BA4\u540E\u4F5C\u4E3A\u5B9E\u9A8C\u9644\u4EF6\u4FDD\u5B58\u3002" + (group?.total > 1 ? " \u672C\u8BB0\u5F55\u5171 " + group.total + " \u7EC4\uFF0C\u8FD9\u662F\u7B2C " + group.number + " \u7EC4\uFF0C\u8BF7\u4FDD\u5B58\u5168\u90E8\u7EC4\u624D\u80FD\u4FDD\u7559\u6240\u6709\u7167\u7247\u3002" : "");
          const label = document.createElement("label"), review = document.createElement("input");
          review.type = "checkbox";
          review.checked = Boolean(item.reviewed);
          label.append(review, document.createTextNode("\u6211\u5DF2\u6838\u5BF9\u76EE\u6807\u5B9E\u9A8C\uFF0C\u53EF\u4EE5\u4FDD\u5B58\u672C\u9644\u4EF6\u3002"));
          review.onchange = () => {
            item.reviewed = review.checked;
            save.disabled = saving || !item.reviewed;
          };
          card.append(description, label);
        } else {
          const editor = document.createElement("textarea");
          editor.value = item.text;
          editor.rows = 6;
          editor.maxLength = 12e3;
          editor.setAttribute("aria-label", "\u6838\u5BF9\u5E76\u7F16\u8F91\u672C\u6BB5\u8BED\u97F3\u8F6C\u5199");
          editor.oninput = () => {
            item.text = editor.value;
            item.reviewed = false;
            review.checked = false;
            save.disabled = true;
            drafts.changed();
          };
          const reviewLabel = document.createElement("label"), review = document.createElement("input");
          review.type = "checkbox";
          review.checked = Boolean(item.reviewed);
          reviewLabel.append(review, document.createTextNode("\u6211\u5DF2\u6838\u5BF9\u8F6C\u5199\u4E2D\u7684\u672F\u8BED\u3001\u6570\u503C\u4E0E\u9690\u79C1\uFF0C\u53EF\u4EE5\u5199\u5165\u5B9E\u9A8C\u8BB0\u5F55\u3002"));
          card.append(editor, reviewLabel);
          review.onchange = () => {
            item.reviewed = review.checked;
            save.disabled = saving || !item.reviewed;
          };
        }
        const actions2 = document.createElement("div");
        actions2.className = "cloud-actions";
        const save = document.createElement("button");
        save.className = "button primary";
        save.textContent = item.saved ? "\u5DF2\u5199\u5165\u6B63\u6587\uFF0C\u79FB\u9664\u5F85\u4FDD\u5B58\u9879" : item.uploadId ? "\u7EE7\u7EED\u5C06\u5DF2\u4E0A\u4F20\u56FE\u7247\u63D2\u5165\u6B63\u6587" : "\u786E\u8BA4\u5E76\u63D2\u5165\u5B9E\u9A8C\u6B63\u6587";
        save.disabled = saving || ["text", "file"].includes(item.kind) && !item.reviewed;
        save.onclick = () => safe3(() => saveItem(item));
        const discard = document.createElement("button");
        discard.className = "button secondary";
        discard.textContent = item.saved ? "\u5B8C\u6210" : "\u4E22\u5F03";
        discard.disabled = saving;
        discard.onclick = () => safe3(async () => {
          const entryId = selected?.id, owner = account;
          if (!item.saved && item.uploadId && !await window.ColorLensConfirmAction("\u79FB\u9664\u5F85\u4FDD\u5B58\u9879", "\u5DF2\u4E0A\u4F20\u7684\u56FE\u7247\u4ECD\u4F1A\u7559\u5728\u5B9E\u9A8C\u9644\u4EF6\u4E2D\u3002", { invoker: discard })) return;
          if (!saving && selected?.id === entryId && account === owner && pending.includes(item)) remove(item);
        });
        actions2.append(save, discard);
        card.append(actions2);
        if (item.error) {
          const error = document.createElement("p");
          error.className = "cloud-warning";
          error.textContent = item.error;
          card.append(error);
        }
        list2.append(card);
      }
      renderSaveProgress();
    }
    function renderSaveProgress() {
      const feedback = element11("capture-save-feedback"), progress = element11("capture-save-progress");
      feedback.hidden = !saveProgress;
      if (!saveProgress) return;
      element11("capture-save-progress-text").textContent = saveProgress.text;
      if (saveProgress.total) {
        progress.max = saveProgress.total;
        progress.value = saveProgress.bytes;
      } else progress.removeAttribute("value");
    }
    async function saveItem(item) {
      if (saving) return;
      if (item.saved) {
        remove(item);
        return;
      }
      if (!selected || selected.id !== item.entryId) throw new Error("\u5F85\u4FDD\u5B58\u5185\u5BB9\u5C5E\u4E8E\u539F\u76EE\u6807\u5B9E\u9A8C\uFF0C\u8BF7\u6062\u590D\u539F\u76EE\u6807\u540E\u518D\u4FDD\u5B58\u3002");
      if (item.kind === "text" && (!item.reviewed || !item.text.trim()) || item.kind === "file" && !item.reviewed) throw new Error("\u8BF7\u5148\u6838\u5BF9\u5E76\u786E\u8BA4\u5F85\u4FDD\u5B58\u5185\u5BB9\u3002");
      saving = true;
      item.error = "";
      saveProgress = { text: "\u6B63\u5728\u6838\u5BF9\u76EE\u6807\u5B9E\u9A8C\u2026" };
      render();
      try {
        await window.ColorLensNotebook.flush();
        let entry = await request("/api/notebook/entry/" + item.entryId);
        if (entry.deleted || entry.data.status !== "draft") throw new Error("\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53EA\u8BFB\u6216\u5220\u9664\uFF0C\u8BF7\u6062\u590D\u4E3A\u8349\u7A3F\u540E\u91CD\u8BD5\u3002");
        const marker = "[\u955C\u6790\u91C7\u96C6\u7F16\u53F7\uFF1A" + item.id + "]";
        if (entry.data.body.includes(marker)) {
          selected = entry;
          item.saved = true;
          remove(item);
          return;
        }
        let addition;
        if (["image", "file"].includes(item.kind)) {
          const checksum = await sha(item.bytes);
          let file = entry.attachments.find((file2) => file2.filename === item.filename && file2.sha256 === checksum);
          if (!file) {
            saveProgress = { text: "\u6B63\u5728\u4E0A\u4F20\u9644\u4EF6\u2026", bytes: 0, total: item.bytes.length };
            renderSaveProgress();
            const result = await uploadFile(entry, item.filename, item.bytes, (bytes, total) => {
              saveProgress = { text: bytes === total ? "\u9644\u4EF6\u5DF2\u4F20\u8F93\uFF0C\u6B63\u5728\u6821\u9A8C\u2026" : `\u5DF2\u4F20\u8F93 ${Math.floor(bytes * 100 / total)}%`, bytes, total };
              renderSaveProgress();
            });
            entry = result.entry;
            file = result.file;
            if (!file) throw new Error("\u9644\u4EF6\u5DF2\u4E0A\u4F20\u4F46\u8FD4\u56DE\u4FE1\u606F\u7F3A\u5931\uFF0C\u8BF7\u4FDD\u7559\u672C\u9875\u540E\u91CD\u8BD5\u3002");
          }
          item.uploadId = file.id;
          const group = item.kind === "file" ? captureArchivePart(file.filename) : null;
          addition = item.kind === "image" ? `
[[colorlens-image:${file.id}]]
${item.source.replaceAll("[[", "\uFF3B\uFF3B")} \xB7 ${item.recordedAt ? "\u622A\u56FE\u91C7\u96C6\uFF1A" + item.recordedAt + " \xB7 \u4F20\u56DE\uFF1A" : "\u91C7\u96C6/\u5BFC\u5165\u65F6\u95F4\uFF1A"}${item.capturedAt}
${marker}
` : `
${item.source.replaceAll("[[", "\uFF3B\uFF3B")} \xB7 ${item.capturedAt}
${group?.total > 1 ? "\u8BB0\u5F55\u5206\u7EC4\u9644\u4EF6\uFF08\u7B2C " + group.number + "/" + group.total + " \u7EC4\uFF0C\u8BF7\u4FDD\u7559\u5168\u90E8\u7EC4\uFF09\uFF1A" : "\u5B8C\u6574\u7ED3\u679C\u5DF2\u4FDD\u5B58\u4E3A\u9644\u4EF6\uFF1A"}${file.filename}\uFF08${file.id}\uFF09
${marker}
`;
        } else addition = `
${item.source.replaceAll("[[", "\uFF3B\uFF3B")} \xB7 ${item.recordedAt ? "\u97F3\u8F68\u91C7\u6837\u5B8C\u6210\uFF1A" + item.recordedAt + " \xB7 \u4F20\u56DE\uFF1A" : ""}${item.capturedAt}
${item.text.trim()}
${marker}
`;
        if (entry.data.body.length + addition.length > 1e5) throw new Error("\u5B9E\u9A8C\u6B63\u6587\u63A5\u8FD1\u957F\u5EA6\u4E0A\u9650\uFF0C\u8BF7\u5148\u6574\u7406\u6216\u62C6\u5206\u8BB0\u5F55\uFF1B\u5F85\u4FDD\u5B58\u5185\u5BB9\u4ECD\u5728\u3002");
        const body = entry.data.body + addition;
        saveProgress = { text: "\u6B63\u5728\u5199\u5165\u5B9E\u9A8C\u6B63\u6587\u2026" };
        renderSaveProgress();
        const updated = await request("/api/notebook/save", { id: entry.id, revision: entry.revision, data: { ...entry.data, body, ...item.kind === "image" ? { body_format: "inline-images-v1" } : {} } });
        if (selected?.id === updated.id) selected = updated;
        item.saved = true;
        remove(item);
        notify2("\u5DF2\u786E\u8BA4\u5199\u5165\u76EE\u6807\u5B9E\u9A8C\u6B63\u6587\uFF0C\u53EF\u91CD\u65B0\u6253\u5F00\u6838\u5BF9\uFF1B\u6CA1\u6709\u81EA\u52A8\u53D1\u9001\u7ED9 AI\u3002");
        if (page.hidden && window.ColorLensNotebook.getEntry()?.id === entry.id && document.documentElement.dataset.workspaceView === "notebook") await window.ColorLensNotebook.openEntry(entry.id);
      } catch (error) {
        try {
          const current = await request("/api/notebook/entry/" + item.entryId);
          if (current.data.body.includes("[\u955C\u6790\u91C7\u96C6\u7F16\u53F7\uFF1A" + item.id + "]")) {
            if (selected?.id === current.id) selected = current;
            item.saved = true;
            remove(item);
            notify2("\u5DF2\u6838\u5BF9\u670D\u52A1\u5668\uFF1A\u8FD9\u9879\u5185\u5BB9\u5DF2\u7ECF\u4FDD\u5B58\uFF0C\u6CA1\u6709\u91CD\u590D\u63D2\u5165\u3002");
            return;
          }
        } catch {
        }
        item.error = error.message + " \u5F85\u4FDD\u5B58\u5185\u5BB9\u4ECD\u5728\u672C\u9875\uFF1B\u91CD\u8BD5\u4F1A\u6838\u5BF9\u9644\u4EF6\u4E0E\u91C7\u96C6\u7F16\u53F7\uFF0C\u4E0D\u91CD\u590D\u63D2\u5165\u3002";
      } finally {
        saving = false;
        saveProgress = null;
        render();
      }
    }
    async function queue(item) {
      if (!selected || item.entryId && selected.id !== item.entryId) {
        if (item.url) URL.revokeObjectURL(item.url);
        throw new Error("\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u91C7\u96C6\u3002");
      }
      const previous = pending.find((current) => current.id === item.id);
      if (previous) {
        if (item.url) URL.revokeObjectURL(item.url);
        if (item.receiptHash && previous.receiptHash && item.receiptHash !== previous.receiptHash) throw new Error("\u540C\u4E00\u91C7\u96C6\u7F16\u53F7\u7684\u5185\u5BB9\u5DF2\u53D8\u5316\uFF0C\u8BF7\u4F5C\u4E3A\u65B0\u5185\u5BB9\u91CD\u65B0\u4F20\u56DE\u3002");
        await drafts.flush();
        notify2("\u6B64\u9879\u5DF2\u5728\u5F85\u4FDD\u5B58\u533A\uFF0C\u6CA1\u6709\u91CD\u590D\u6DFB\u52A0\u3002");
        return;
      }
      if (pending.length >= 10 || pending.reduce((total, current) => total + (current.bytes?.length || 0), 0) + (item.bytes?.length || 0) > 32 * 1048576) {
        if (item.url) URL.revokeObjectURL(item.url);
        throw new Error("\u5F85\u4FDD\u5B58\u533A\u6700\u591A 10 \u9879/32 MB\uFF0C\u8BF7\u5148\u4FDD\u5B58\u6216\u4E22\u5F03\u5DF2\u6709\u5185\u5BB9\u3002");
      }
      item.entryId = selected.id;
      pending.push(item);
      render(item.id);
      drafts.changed();
      await drafts.flush();
      notify2("\u6536\u5230\u65B0\u7684\u5F85\u4FDD\u5B58\u5185\u5BB9\uFF0C\u8BF7\u6838\u5BF9\u540E\u9010\u9879\u786E\u8BA4\uFF1B\u5C1A\u672A\u4E0A\u4F20\u3002");
    }
    async function list(preferred, { signal, pageOffset = offset } = {}) {
      const serial = ++sequence, owner = account;
      const current = () => serial === sequence && owner === account && !signal?.aborted;
      const query2 = searchInput.value.trim();
      const result = await request("/api/notebook?status=draft&offset=" + pageOffset + "&q=" + encodeURIComponent(query2), void 0, { signal });
      if (!current()) return;
      const selector = element11("capture-entry"), entries = result.entries.filter((entry) => entry.data.status === "draft" && !entry.deleted);
      const matched = entries.length;
      if (preferred && !entries.some((entry) => entry.id === preferred)) {
        const entry = await request("/api/notebook/entry/" + preferred, void 0, { signal });
        if (!current()) return;
        if (!entry.deleted && entry.data.status === "draft") entries.unshift(entry);
      }
      if ((pending.length || !preferred && session?.entryId === selected?.id) && selected && !entries.some((entry) => entry.id === selected.id)) entries.unshift(selected);
      const next = entries.find((entry) => entry.id === preferred) || entries.find((entry) => entry.id === selected?.id) || entries[0];
      if (!pending.length && session && session.entryId !== next?.id) {
        if (!await disconnect("\u6B63\u5728\u7ED3\u675F\u4E0A\u4E00\u4E2A\u5B9E\u9A8C\u7684\u91C7\u96C6\u2026")) throw new Error("\u5C1A\u672A\u786E\u8BA4\u539F\u5B9E\u9A8C\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u5728\u91C7\u96C6\u7A97\u53E3\u6216 Windows \u52A9\u624B\u4E2D\u505C\u6B62\u540E\u91CD\u8BD5\u3002");
        if (!current()) return;
      }
      selector.replaceChildren();
      for (const entry of entries) {
        const option5 = document.createElement("option");
        option5.value = entry.id;
        option5.textContent = entry.data.title;
        selector.append(option5);
      }
      if (preferred && entries.some((entry) => entry.id === preferred)) selector.value = preferred;
      else if (selected && entries.some((entry) => entry.id === selected.id)) selector.value = selected.id;
      if (!pending.length) selected = entries.find((entry) => entry.id === selector.value) || null;
      selector.disabled = !entries.length || Boolean(pending.length);
      if (pending.length && selected) selector.value = selected.id;
      openHelper.disabled = connect.disabled = record.disabled = !selected;
      element11("capture-import").disabled = !selected;
      element11("capture-ai").disabled = !selected;
      createEntry.hidden = Boolean(selected) || Boolean(query2);
      offset = pageOffset;
      element11("capture-prev").disabled = offset === 0;
      element11("capture-next").disabled = offset + result.entries.length >= result.total;
      element11("capture-prev").parentElement.hidden = element11("capture-prev").disabled && element11("capture-next").disabled;
      element11("capture-target-status").textContent = selected ? "\u622A\u56FE\u548C\u8F6C\u5199\u7ECF\u786E\u8BA4\u540E\uFF0C\u4FDD\u5B58\u5230\u6240\u9009\u5B9E\u9A8C\u3002" : "\u6CA1\u6709\u53EF\u7F16\u8F91\u7684\u5B9E\u9A8C\u8BB0\u5F55\u3002";
      await guidance.select(selected?.id || null);
      drafts.scopeChanged();
      return { query: query2, matched };
    }
    function listFeedback(message, label, action) {
      const feedback = element11("capture-list-feedback"), button5 = element11("capture-list-action");
      feedback.hidden = !message;
      element11("capture-list-status").textContent = message;
      button5.hidden = !action;
      button5.textContent = label || "";
      button5.onclick = action ? () => {
        searchInput.focus({ preventScroll: true });
        action();
      } : null;
    }
    async function refreshList(pageOffset) {
      const serial = sequence + 1, owner = account;
      const current = () => sequence === serial && owner === account && !page.hidden;
      listFeedback("\u6B63\u5728\u67E5\u627E\u53EF\u7F16\u8F91\u5B9E\u9A8C\u2026");
      try {
        const result = await list(selected?.id, { pageOffset });
        if (!result || !current()) return;
        if (result.query && !result.matched) {
          listFeedback("\u6CA1\u6709\u7B26\u5408\u641C\u7D22\u6761\u4EF6\u7684\u8349\u7A3F\u3002", "\u67E5\u770B\u5168\u90E8\u8349\u7A3F", () => {
            searchInput.value = "";
            void refreshList(0);
          });
        } else listFeedback("");
      } catch (error) {
        if (current()) listFeedback("\u672A\u80FD\u8BFB\u53D6\u5B9E\u9A8C\u5217\u8868\u3002" + error.message, "\u91CD\u8BD5\u8BFB\u53D6\u5B9E\u9A8C", () => void refreshList(pageOffset));
      }
    }
    async function authorise(active) {
      if (active.phase === "disconnected") return;
      const issued = await request("/api/capture/ticket", { id: active.entryId, nonce: active.nonce });
      if (session !== active || active.source.closed || active.phase === "disconnected") return;
      if (active.userId && issued.user_id !== active.userId) throw new Error("\u767B\u5F55\u8D26\u53F7\u5DF2\u53D8\u5316\uFF0C\u91C7\u96C6\u7A97\u53E3\u5DF2\u5173\u95ED\u3002");
      active.userId = issued.user_id;
      active.expiresAt = issued.expires_at;
      active.ticket = issued.ticket;
      active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "authorise", ticket: issued.ticket }, active.origin);
    }
    async function recoverCapture(active, requestId) {
      if (active.phase !== "disconnected" || active.recovering) return;
      active.recovering = true;
      const reply = (type, data) => active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type, requestId, ...data }, active.origin);
      try {
        if (active.entryId !== selected?.id) throw new Error("\u4E3B\u9875\u9762\u7684\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u4ECE\u955C\u6790\u91CD\u65B0\u6253\u5F00\u91C7\u96C6\u3002");
        const issued = await request("/api/capture/ticket", { id: active.entryId, nonce: active.nonce }, { signal: AbortSignal.timeout(8e3) });
        if (session !== active || active.source.closed) return;
        if (issued.user_id !== active.userId || issued.entry_id !== selected?.id) throw new Error("\u8D26\u53F7\u6216\u76EE\u6807\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u4ECE\u955C\u6790\u91CD\u65B0\u6253\u5F00\u91C7\u96C6\u3002");
        active.expiresAt = issued.expires_at;
        active.ticket = issued.ticket;
        reply("recover-authorise", { ticket: issued.ticket });
      } catch (error) {
        if (session !== active || active.source.closed) return;
        const status = String(error.message || "\u5B9E\u9A8C\u6388\u6743\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002").slice(0, 300);
        reply("recover-error", { message: status });
        notify2(status);
      } finally {
        active.recovering = false;
      }
    }
    function openCapture(quick, shouldRecord = false) {
      void safe3(async () => {
        if (!selected) throw new Error("\u8BF7\u5148\u9009\u62E9\u76EE\u6807\u5B9E\u9A8C\u3002");
        const origin = captureOrigin(element11("capture-helper").value.trim());
        if (session?.entryId === selected.id && session.origin === origin && !session.source.closed && session.phase !== "disconnected") {
          session.source.focus();
          if (shouldRecord) {
            session.record = true;
            armRecording(session);
          }
          if (!session.phase) notify2("\u5DF2\u6253\u5F00\u672C\u5B9E\u9A8C\u7684\u91C7\u96C6\u7A97\u53E3\u3002");
          return;
        }
        const closed = disconnect();
        const source = window.open("about:blank", "_blank", "popup,width=1240,height=980");
        if (!source) throw new Error("\u6D4F\u89C8\u5668\u963B\u6B62\u4E86\u7A97\u53E3\uFF0C\u8BF7\u5141\u8BB8\u672C\u6B21\u7528\u6237\u4E3B\u52A8\u6253\u5F00\u7684\u91C7\u96C6\u7A97\u53E3\u3002");
        const nonce = captureNonce();
        const active = { source, origin, nonce, entryId: selected.id, userId: null, expiresAt: Date.now() + 6e5, seen: /* @__PURE__ */ new Set(), record: shouldRecord, ready: false };
        session = active;
        showConnection("opening");
        try {
          if (!await closed) throw new Error("\u5C1A\u672A\u786E\u8BA4\u539F\u5B9E\u9A8C\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u5728\u91C7\u96C6\u7A97\u53E3\u6216 Windows \u52A9\u624B\u4E2D\u505C\u6B62\u540E\u91CD\u8BD5\u3002");
          await window.ColorLensNotebook.flush();
          if (session !== active || active.entryId !== selected?.id) {
            source.close();
            return;
          }
          const issued = await request("/api/capture/ticket", { id: active.entryId, nonce });
          if (session !== active || source.closed) {
            source.close();
            return;
          }
          active.ticket = issued.ticket;
          active.userId = issued.user_id;
          active.expiresAt = issued.expires_at;
          const target = new URL("/capture.html", origin);
          target.searchParams.set("parent", location.origin);
          target.searchParams.set("appearance", appearance());
          if (quick) target.searchParams.set("connect", "quick");
          if (shouldRecord) target.searchParams.set("record", "1");
          target.hash = nonce;
          source.location = target.href;
          notify2("\u6B63\u5728\u6253\u5F00\u7535\u8111\u52A9\u624B\u2026");
          connect.textContent = "\u6253\u5F00\u91C7\u96C6\u7A97\u53E3";
          record.textContent = "\u5F55\u50CF\u5F53\u524D\u5B9E\u9A8C";
          active.connectionWait = setTimeout(() => {
            if (session !== active) return;
            source.close();
            disconnect("\u8FD8\u6CA1\u6709\u6536\u5230\u7535\u8111\u52A9\u624B\u7684\u54CD\u5E94\u3002\u8BF7\u6253\u5F00 Windows \u91C7\u96C6\u52A9\u624B\uFF0C\u7136\u540E\u70B9\u201C\u8FDE\u63A5\u773C\u955C\u201D\u91CD\u8BD5\u3002");
          }, 8500);
          renewal = setInterval(() => {
            void authorise(active).catch((error) => disconnect(error.message));
          }, 24e4);
          watcher = setInterval(() => {
            if (session === active && (source.closed || active.phase !== "disconnected" && Date.now() >= active.expiresAt)) disconnect("\u91C7\u96C6\u7A97\u53E3\u5DF2\u5173\u95ED\uFF0C\u5F85\u4FDD\u5B58\u5185\u5BB9\u4ECD\u4FDD\u7559\u3002");
          }, 1e3);
        } catch (error) {
          source.close();
          if (session?.source === source) disconnect();
          throw error;
        }
      });
    }
    connect.onclick = () => openCapture(true);
    record.onclick = () => openCapture(true, true);
    openHelper.onclick = () => openCapture(false);
    createEntry.onclick = () => {
      void safe3(async () => {
        createEntry.disabled = true;
        try {
          await window.ColorLensNotebook.flush();
          const label = (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
          const entry = await request("/api/notebook/create", { data: { title: "\u773C\u955C\u91C7\u96C6 " + label } });
          offset = 0;
          await list(entry.id);
          record.focus();
        } finally {
          createEntry.disabled = false;
        }
      });
    };
    window.addEventListener("message", (event) => {
      void safe3(async () => {
        if (event.data?.type === "closed" && closingCapture && captureMessage(event, { ...closingCapture.active, expiresAt: Infinity })) {
          closingCapture.finish(true);
          return;
        }
        const active = session;
        const recoveryRequest = active?.phase === "disconnected" && event.data?.type === "recover";
        const message = captureMessage(event, recoveryRequest ? { ...active, expiresAt: Infinity } : active);
        if (!message) return;
        if (message.type === "recover") {
          await recoverCapture(active, message.requestId);
          return;
        }
        if (active.phase === "disconnected" && !["connection-status", "closed"].includes(message.type)) return;
        if (message.type === "ready") {
          clearTimeout(active.connectionWait);
          active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "authorise", ticket: active.ticket }, active.origin);
          active.ready = true;
          shareAppearance(active);
          armRecording(active);
          notify2("\u52A9\u624B\u5DF2\u6253\u5F00\uFF0C\u6B63\u5728\u914D\u5BF9\u5F53\u524D\u5B9E\u9A8C\u3002");
          active.connectionWait = setTimeout(() => {
            if (session === active && !active.phase) notify2("\u8BF7\u6309\u7535\u8111\u52A9\u624B\u7A97\u53E3\u91CC\u7684\u63D0\u793A\u8FDE\u63A5\u773C\u955C\u3002");
          }, 8e3);
          return;
        }
        if (message.type === "connection-status") {
          clearTimeout(active.connectionWait);
          active.phase = message.phase;
          showConnection(message.phase);
          if (message.phase === "disconnected") {
            active.record = false;
            guidance.disconnect();
            colorTrend.disconnect();
            phoneStatus.hidden = true;
            connect.textContent = "\u91CD\u65B0\u8FDE\u63A5\u773C\u955C";
            record.textContent = "\u91CD\u65B0\u8FDE\u63A5\u5E76\u5F55\u50CF";
          } else {
            connect.textContent = "\u6253\u5F00\u91C7\u96C6\u7A97\u53E3";
            record.textContent = "\u5F55\u50CF\u5F53\u524D\u5B9E\u9A8C";
          }
          notify2({ ready: "\u52A9\u624B\u5DF2\u914D\u5BF9\uFF0C\u53EF\u5728\u7535\u8111\u7A97\u53E3\u5F00\u59CB\u63A5\u6536\u3002", "choose-network": "\u8BF7\u5728\u7535\u8111\u7A97\u53E3\u9009\u62E9\u773C\u955C\u6240\u5728\u7684\u7F51\u7EDC\u3002", starting: "\u6B63\u5728\u542F\u52A8\u63A5\u6536\uFF0CWindows \u5982\u6709\u63D0\u793A\u8BF7\u786E\u8BA4\u3002", waiting: "\u7535\u8111\u5DF2\u5C31\u7EEA\u3002\u8BF7\u6309\u91C7\u96C6\u7A97\u53E3\u7684\u63D0\u793A\u5728\u624B\u673A\u5F00\u64AD\u3002", live: "\u5DF2\u6536\u5230\u773C\u955C\u76F4\u64AD\uFF0C\u53EF\u76F4\u63A5\u5F55\u50CF\u6216\u7559\u56FE\u3002", error: "\u8FDE\u63A5\u9700\u8981\u5904\u7406\u3002\u6253\u5F00\u7535\u8111\u7A97\u53E3\u67E5\u770B\u63D0\u793A\u3002", disconnected: "\u91C7\u96C6\u8FDE\u63A5\u5DF2\u65AD\u5F00\u3002\u53EF\u5728\u539F\u7A97\u53E3\u6062\u590D\u672C\u5B9E\u9A8C\uFF0C\u8349\u7A3F\u4ECD\u4FDD\u7559\u3002" }[message.phase]);
          return;
        }
        if (message.type === "phone-status") {
          phoneStatus.textContent = { unpaired: "\u624B\u673A\u52A9\u624B\u672A\u914D\u5BF9\u3002\u53EF\u5728\u7535\u8111\u7A97\u53E3\u7684\u8BBE\u5907\u8BBE\u7F6E\u91CC\u914D\u5BF9\u3002", waiting: "\u7B49\u5F85\u5DF2\u914D\u5BF9\u7684\u624B\u673A\u52A9\u624B\u3002", online: "\u624B\u673A\u52A9\u624B\u5728\u7EBF\u3002" }[message.phase];
          phoneStatus.hidden = false;
          return;
        }
        if (message.type === "closed") {
          disconnect("\u91C7\u96C6\u7A97\u53E3\u5DF2\u5173\u95ED\uFF1B\u5F85\u4FDD\u5B58\u5185\u5BB9\u6CA1\u6709\u81EA\u52A8\u4E0A\u4F20\u3002");
          return;
        }
        if (await previewController.receive(message, active)) return;
        if (message.type === "guide-open" && active.entryId === selected?.id) {
          if (!page.hidden) focusGuidance();
          return;
        }
        if (["guide-command", "guide-live-status"].includes(message.type)) {
          if (active.entryId === selected?.id) guidance.receive(message);
          return;
        }
        if (message.type === "observation-unavailable") {
          guidance.receive(message);
          colorTrend.receive(message);
          return;
        }
        const target = () => {
          if (session !== active || active.phase === "disconnected" || !selected || active.entryId !== selected.id) throw new Error("\u76EE\u6807\u5B9E\u9A8C\u5DF2\u6539\u53D8\u6216\u91C7\u96C6\u8FDE\u63A5\u5DF2\u4E2D\u65AD\uFF0C\u672A\u63A5\u6536\u8FD9\u9879\u5185\u5BB9\u3002");
        };
        if (message.type === "observation") {
          target();
          const bitmap = await createImageBitmap(new Blob([message.image], { type: "image/jpeg" })), valid2 = bitmap.width === message.width && bitmap.height === message.height;
          bitmap.close();
          target();
          if (!valid2) throw new Error("\u89C2\u5BDF\u622A\u56FE\u5C3A\u5BF8\u4E0D\u5339\u914D\u3002");
          guidance.receive(message);
          colorTrend.receive(message);
          return;
        }
        const reply = (accepted2, text2) => {
          try {
            active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "transfer-result", requestId: message.id, accepted: accepted2, message: String(text2).slice(0, 300) }, active.origin);
          } catch {
          }
        };
        const fingerprint = (value) => sha(new TextEncoder().encode(JSON.stringify(value)));
        try {
          target();
          if (message.type === "archive") {
            const bytes = new Uint8Array(message.archive), checksum = await sha(bytes);
            if (checksum !== message.sha256) throw new Error("\u8D44\u6599\u5305\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u4F20\u5165\u3002");
            target();
            const key2 = checksum.slice(0, 32), id = [key2.slice(0, 8), key2.slice(8, 12), key2.slice(12, 16), key2.slice(16, 20), key2.slice(20)].join("-");
            await queue({ kind: "file", id, entryId: active.entryId, source: message.source, capturedAt: message.capturedAt, bytes, filename: message.filename, receiptHash: checksum, reviewed: false });
          } else if (message.type === "frame") {
            const bytes = new Uint8Array(message.image), blob = new Blob([bytes], { type: "image/jpeg" }), bitmap = await readCaptureBitmap(blob), valid2 = bitmap.width === message.width && bitmap.height === message.height;
            bitmap.close();
            if (!valid2) throw new Error("\u622A\u56FE\u5C3A\u5BF8\u6821\u9A8C\u5931\u8D25\uFF0C\u672A\u63A5\u6536\u3002");
            const checksum = await sha(bytes), receiptHash = await fingerprint(["frame", checksum, message.width, message.height, message.recordedAt || null, message.source]);
            target();
            const id = message.captureId || message.id;
            await queue({ kind: "image", id, entryId: active.entryId, source: message.source, capturedAt: message.capturedAt, recordedAt: message.recordedAt, bytes, url: URL.createObjectURL(blob), filename: "\u773C\u955C\u622A\u5E27-" + id + ".jpg", receiptHash });
          } else {
            const receiptHash = await fingerprint(["transcript", message.text, message.recordedAt || null, message.source]);
            target();
            await queue({ kind: "text", id: message.captureId || message.id, entryId: active.entryId, source: message.source, capturedAt: message.capturedAt, recordedAt: message.recordedAt, text: message.text, receiptHash, reviewed: false });
          }
          target();
          reply(true, "\u5DF2\u8FDB\u5165\u300C" + selected.data.title + "\u300D\u7684\u5F85\u4FDD\u5B58\u533A\uFF0C\u4ECD\u9700\u6838\u5BF9\u5E76\u786E\u8BA4\u4FDD\u5B58\u3002");
        } catch (error) {
          reply(false, error.message);
          throw error;
        }
      });
    });
    element11("capture-import").onclick = () => element11("capture-files").click();
    element11("capture-files").onchange = () => {
      void safe3(async () => {
        const owner = account, entryId = selected?.id;
        try {
          for (const file of element11("capture-files").files) {
            if (!entryId || !file.size || file.size > 20 * 1048576 || !/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error("\u539F\u56FE\u8BF7\u9009\u62E9 20 MB \u4EE5\u5185\u7684 JPEG\u3001PNG \u6216 WebP\u3002");
            const bytes = new Uint8Array(await file.arrayBuffer()), format3 = inspectImageFormat(bytes);
            if (!format3 || format3.animated) throw new Error("\u8BF7\u9009\u62E9\u9759\u6001 JPEG\u3001PNG \u6216 WebP \u539F\u56FE\u3002");
            const blob = new Blob([bytes], { type: format3.mime }), bitmap = await readCaptureBitmap(blob);
            const valid2 = bitmap.width * bitmap.height <= 32e6;
            bitmap.close();
            if (!valid2) throw new Error("\u539F\u56FE\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\uFF0C\u8BF7\u53E6\u9009\u56FE\u7247\u3002");
            if (account !== owner) throw new Error("\u767B\u5F55\u8D26\u53F7\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u7167\u7247\u3002");
            await queue({
              kind: "image",
              id: crypto.randomUUID(),
              entryId,
              source: "\u5B98\u65B9 App \u5BFC\u51FA\u539F\u56FE\uFF08\u7528\u6237\u9009\u62E9\uFF0C\u62CD\u6444\u65F6\u95F4\u672A\u9A8C\u8BC1\uFF09",
              capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
              bytes,
              url: URL.createObjectURL(blob),
              filename: file.name
            });
          }
        } finally {
          element11("capture-files").value = "";
        }
      });
    };
    element11("capture-entry").onchange = () => {
      void safe3(async () => {
        const selector = element11("capture-entry");
        if (pending.length) {
          selector.value = selected.id;
          throw new Error("\u8BF7\u5148\u4FDD\u5B58\u6216\u4E22\u5F03\u539F\u5B9E\u9A8C\u7684\u5F85\u4FDD\u5B58\u5185\u5BB9\uFF0C\u518D\u5207\u6362\u76EE\u6807\u3002");
        }
        listFeedback("");
        const target = selector.value, owner = account, serial = ++sequence;
        const closed = disconnect("\u6B63\u5728\u7ED3\u675F\u4E0A\u4E00\u4E2A\u5B9E\u9A8C\u7684\u91C7\u96C6\u2026");
        selector.disabled = connect.disabled = record.disabled = openHelper.disabled = true;
        try {
          if (!await closed) throw new Error("\u5C1A\u672A\u786E\u8BA4\u539F\u5B9E\u9A8C\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u5728\u91C7\u96C6\u7A97\u53E3\u6216 Windows \u52A9\u624B\u4E2D\u505C\u6B62\u540E\u91CD\u8BD5\u3002");
          const entry = await request("/api/notebook/entry/" + target);
          if (account !== owner || sequence !== serial) return;
          if (entry.deleted || entry.data.status !== "draft") throw new Error("\u6240\u9009\u5B9E\u9A8C\u5DF2\u9501\u5B9A\uFF0C\u8BF7\u5237\u65B0\u5B9E\u9A8C\u5217\u8868\u3002");
          selected = entry;
          await guidance.select(selected.id);
          drafts.scopeChanged();
          notify2("\u5DF2\u9009\u62E9\u300C" + entry.data.title + "\u300D\uFF0C\u53EF\u4EE5\u8FDE\u63A5\u773C\u955C\u3002");
        } finally {
          if (account === owner && sequence === serial) {
            selector.value = selected?.id || "";
            render();
            connect.disabled = record.disabled = openHelper.disabled = !selected;
          }
        }
      });
    };
    element11("capture-discard-all").onclick = () => safe3(async () => {
      const entryId = selected?.id, owner = account, items = pending.slice();
      if (!await window.ColorLensConfirmAction("\u4E22\u5F03\u5F85\u4FDD\u5B58\u5185\u5BB9", "\u786E\u8BA4\u540E\u4F1A\u79FB\u9664\u5F53\u524D\u5217\u51FA\u7684\u5F85\u4FDD\u5B58\u9879\u3002\u5DF2\u7ECF\u4E0A\u4F20\u7684\u9644\u4EF6\u4ECD\u53EF\u4ECE\u5B9E\u9A8C\u8BB0\u5F55\u67E5\u770B\u3002") || saving || selected?.id !== entryId || account !== owner) return;
      if (items.length === pending.length && items.every((item, index) => item === pending[index])) {
        clear();
        await list(entryId);
      } else notify2("\u5F85\u4FDD\u5B58\u5185\u5BB9\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u65B0\u786E\u8BA4\u3002");
    });
    element11("capture-search-button").onclick = () => void refreshList(0);
    element11("capture-prev").onclick = () => void refreshList(Math.max(0, offset - 40));
    element11("capture-next").onclick = () => void refreshList(offset + 40);
    element11("capture-ai").onclick = () => {
      void safe3(() => window.ColorLensNotebook.openPage("ai", selected.id));
    };
    toolbar.onclick = () => {
      void safe3(() => window.ColorLensNotebook.openPage("glasses", window.ColorLensNotebook.getEntry()?.id));
    };
    navigation.onclick = mobile.onclick = () => {
      void safe3(() => window.ColorLensNotebook.openPage("glasses"));
    };
    window.addEventListener("beforeunload", (event) => {
      if (pending.length || saving) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    window.addEventListener("pagehide", () => {
      const active = session;
      if (active?.source && !active.source.closed) active.source.postMessage({ protocol: captureProtocol, nonce: active.nonce, type: "parent-closing" }, active.origin);
    });
    setInterval(() => {
      guidance.connected();
      colorTrend.connected();
    }, 2e3);
    toolbar.textContent = "\u773C\u955C\u91C7\u96C6";
    page.querySelector("h1").textContent = "\u773C\u955C\u91C7\u96C6";
    page.querySelector(".dialog-description").textContent = "\u5728\u540C\u4E00\u5C40\u57DF\u7F51\u8FDE\u63A5\u773C\u955C\u3002\u7528\u7535\u8111\u7A97\u53E3\u67E5\u770B\u76F4\u64AD\u3001\u5F55\u50CF\u548C\u7559\u56FE\u3002";
    return { async open(preferred, signal) {
      listFeedback("");
      await list(preferred || selected?.id, { signal });
      if (!signal?.aborted) render();
    }, onAccount(user) {
      const identity2 = user?.id || user?.email;
      if (account && account !== identity2) {
        selected = null;
        selectedPreview = null;
        disconnect();
        videoHistory.close();
        guidance.reset();
        colorTrend.reset();
        clear(true);
      }
      account = identity2;
      drafts.scopeChanged();
    }, async confirmExit() {
      const owner = account, entryId = selected?.id;
      if (saving) return false;
      const items = pending.length, observations = colorTrend.hasUnsaved();
      if (items || observations) {
        const notice = [
          items && (drafts.enabled() ? "\u5F85\u4FDD\u5B58\u533A\u4ECD\u6709\u5185\u5BB9\u3002\u663E\u793A\u201C\u5DF2\u6682\u5B58\u201D\u7684\u7248\u672C\u53EF\u4EE5\u5728\u6B64\u6D4F\u89C8\u5668\u6062\u590D\u3002" : "\u5F85\u4FDD\u5B58\u533A\u7684\u5185\u5BB9\u4F1A\u968F\u9000\u51FA\u4E22\u5931\u3002"),
          observations && "\u672C\u9875\u5C1A\u6709\u672A\u5BFC\u51FA\u7684\u663E\u8272\u7ED3\u679C\u3002"
        ].filter(Boolean).join(" ");
        if (!await window.ColorLensConfirmAction("\u4ECD\u7136\u9000\u51FA\u8D26\u53F7", notice)) return false;
        if (account !== owner || selected?.id !== entryId || pending.length !== items || saving) return false;
      }
      disconnect();
      videoHistory.close();
      clear(true);
      return true;
    } };
  }

  // src/templates.mjs
  var sections = ["purpose", "materials", "procedure", "results", "discussion"];
  var plainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
  function cleanTemplate(input) {
    check(plainObject(input), "\u6A21\u677F\u683C\u5F0F\u65E0\u6548\u3002");
    const result = { title: text(input.title, 100, "\u6A21\u677F\u540D\u79F0", true).trim(), description: text(input.description ?? "", 1e3, "\u6A21\u677F\u8BF4\u660E"), kind: input.kind ?? "course", sections: {}, fields: [], steps: [] };
    check(["course", "research", "general"].includes(result.kind), "\u6A21\u677F\u5B9E\u9A8C\u7C7B\u522B\u65E0\u6548\u3002");
    check(plainObject(input.sections ?? {}), "\u6A21\u677F\u680F\u76EE\u683C\u5F0F\u65E0\u6548\u3002");
    for (const key2 of sections) result.sections[key2] = text(input.sections?.[key2] ?? "", 6e3, "\u6A21\u677F\u680F\u76EE");
    check(Array.isArray(input.fields ?? []) && (input.fields ?? []).length <= 12, "\u6BCF\u4E2A\u6A21\u677F\u6700\u591A 12 \u4E2A\u7ED3\u6784\u5316\u5B57\u6BB5\u3002");
    const keys = /* @__PURE__ */ new Set();
    for (const item of input.fields ?? []) {
      check(plainObject(item), "\u6A21\u677F\u5B57\u6BB5\u683C\u5F0F\u65E0\u6548\u3002");
      check(typeof item.key === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(item.key) && !["constructor", "prototype", "__proto__"].includes(item.key) && !keys.has(item.key), "\u5B57\u6BB5\u6807\u8BC6\u5FC5\u987B\u552F\u4E00\uFF0C\u4F7F\u7528\u5C0F\u5199\u82F1\u6587\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u4E0B\u5212\u7EBF\u3002");
      keys.add(item.key);
      check(["text", "number", "date", "select", "checkbox"].includes(item.type), "\u4E0D\u652F\u6301\u6B64\u5B57\u6BB5\u7C7B\u578B\u3002");
      check(typeof item.required === "boolean", "\u8BF7\u660E\u786E\u5B57\u6BB5\u662F\u5426\u5FC5\u586B\u3002");
      const field2 = { key: item.key, label: text(item.label, 80, "\u5B57\u6BB5\u540D\u79F0", true).trim(), type: item.type, required: item.required, unit: text(item.unit ?? "", 30, "\u5355\u4F4D"), description: text(item.description ?? "", 240, "\u5B57\u6BB5\u8BF4\u660E"), options: [] };
      if (field2.type === "select") {
        check(Array.isArray(item.options) && item.options.length >= 2 && item.options.length <= 30, "\u4E0B\u62C9\u5B57\u6BB5\u9700\u8981 2\u201330 \u4E2A\u9009\u9879\u3002");
        field2.options = item.options.map((option5) => text(option5, 80, "\u9009\u9879", true).trim());
        check(new Set(field2.options).size === field2.options.length, "\u4E0B\u62C9\u9009\u9879\u4E0D\u80FD\u91CD\u590D\u3002");
      }
      result.fields.push(field2);
    }
    check(Array.isArray(input.steps ?? []) && (input.steps ?? []).length <= 16, "\u6BCF\u4E2A\u6A21\u677F\u6700\u591A 16 \u4E2A\u68C0\u67E5\u9879\u3002");
    result.steps = (input.steps ?? []).map((step) => text(step, 160, "\u68C0\u67E5\u9879", true).trim());
    check(new Set(result.steps).size === result.steps.length, "\u68C0\u67E5\u9879\u4E0D\u80FD\u91CD\u590D\u3002");
    check(encoder.encode(JSON.stringify(result)).length <= 5e4, "\u6A21\u677F\u8FC7\u5927\uFF0C\u8BF7\u7B80\u5316\u680F\u76EE\u548C\u5B57\u6BB5\u3002");
    return result;
  }
  var field = (key2, label, type = "text", required = false, unit = "") => ({ key: key2, label, type, required, unit });
  var builtinTemplates = [
    { id: "builtin-qpcr", revision: 1, definition: cleanTemplate({ title: "qPCR / RT-qPCR \u5B9E\u9A8C\u8BB0\u5F55", description: "\u8BB0\u5F55\u6837\u672C\u3001\u5185\u53C2\u3001\u539F\u59CB\u8BFB\u6570\u548C\u8BA1\u7B97\u524D\u63D0\uFF1B\u4E0D\u662F\u4EEA\u5668\u8BF4\u660E\u4E66\u6216\u663E\u8457\u6027\u5224\u5B9A\u3002", kind: "research", sections: { purpose: "\u8BB0\u5F55\u672C\u6B21\u6BD4\u8F83\u7684\u76EE\u6807\u57FA\u56E0\u3001\u7EC4\u522B\u53CA\u95EE\u9898\u3002", materials: "\u8BB0\u5F55\u8BD5\u5242\u3001\u5F15\u7269\u3001\u5185\u53C2\u9009\u62E9\u4F9D\u636E\u3001\u5382\u5BB6\u8D27\u53F7\u4E0E\u6279\u6B21\u3002", procedure: "\u6309\u5DF2\u9A8C\u8BC1\u7684\u672C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u64CD\u4F5C\u3002\u8BB0\u5F55\u5BF9\u7167\u3001\u6280\u672F\u5B54\u4E0E\u72EC\u7ACB\u6837\u672C\u7684\u5BF9\u5E94\u5173\u7CFB\uFF0C\u4FDD\u7559\u539F\u59CB\u6269\u589E\u548C\u7194\u89E3\u8D44\u6599\u3002", results: "\u586B\u5199\u771F\u5B9E Ct / \u0394Ct \u6216\u5173\u8054\u5206\u6790\u5FEB\u7167\uFF1B\u4E0D\u8981\u628A\u672A\u6269\u589E\u586B\u4E3A 0\u3002", discussion: "\u68C0\u67E5\u6548\u7387\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u3001\u5F02\u5E38\u4E0E\u672A\u6EE1\u8DB3\u7684\u524D\u63D0\uFF1B\u5047\u8BBE\u4E0E\u4E8B\u5B9E\u5206\u5F00\u8BB0\u5F55\u3002" }, fields: [field("sample_batch", "\u6837\u672C\u6279\u6B21", "text", true), field("reference_gene", "\u5185\u53C2\u540D\u79F0", "text", true), field("instrument", "\u4EEA\u5668"), field("kit_lot", "\u8BD5\u5242\u6279\u53F7")], steps: ["\u5DF2\u533A\u5206\u72EC\u7ACB\u6837\u672C\u548C\u6280\u672F\u91CD\u590D", "\u5DF2\u68C0\u67E5\u5BF9\u7167\u53CA\u539F\u59CB\u66F2\u7EBF", "\u5DF2\u4FDD\u7559\u539F\u59CB\u6570\u636E\u548C\u6240\u7528\u8BA1\u7B97\u65B9\u6CD5"] }) },
    { id: "builtin-elisa", revision: 1, definition: cleanTemplate({ title: "ELISA \u5B9E\u9A8C\u8BB0\u5F55", description: "\u7528\u4E8E\u89C4\u8303\u8BB0\u5F55\u5B9E\u9645\u8BD5\u5242\u76D2\u548C\u672C\u6279\u6B21\u6807\u51C6\u54C1\uFF1B\u5F53\u524D\u5E38\u89C4 OD \u5DE5\u5177\u4E0D\u81EA\u52A8\u53CD\u7B97\u672A\u77E5\u6D53\u5EA6\u3002", kind: "research", sections: { purpose: "\u8BB0\u5F55\u5F85\u6D4B\u6307\u6807\u3001\u6837\u672C\u4E0E\u6BD4\u8F83\u76EE\u7684\u3002", materials: "\u6309\u5B9E\u9645\u8BD5\u5242\u76D2\u586B\u5199\u5382\u5BB6\u3001\u8D27\u53F7\u3001\u7269\u79CD\u3001\u6279\u53F7\u548C\u8BF4\u660E\u4E66\u7248\u672C\u3002", procedure: "\u8BB0\u5F55\u672C\u6279\u6B21\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u3001\u5BF9\u7167\u3001\u677F\u4F4D\u3001\u7A00\u91CA\u53CA\u4EEA\u5668\u8BFB\u6570\u8BBE\u7F6E\u3002\u64CD\u4F5C\u6761\u4EF6\u4EE5\u5B9E\u9645\u8BF4\u660E\u4E66\u548C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u4E3A\u51C6\u3002", results: "\u4FDD\u5B58\u539F\u59CB OD\u3001\u80CC\u666F\u5904\u7406\u548C\u91CD\u590D\u5B54\u6570\u636E\uFF1B\u672A\u7ECF\u6821\u51C6\u4E0D\u5F97\u586B\u5165\u63A8\u6D4B\u6D53\u5EA6\u3002", discussion: "\u8BB0\u5F55\u5F02\u5E38\u3001\u8303\u56F4\u9650\u5236\u4E0E\u540E\u7EED\u590D\u6D4B\u8BA1\u5212\u3002" }, fields: [field("analyte", "\u68C0\u6D4B\u6307\u6807", "text", true), field("kit_lot", "\u8BD5\u5242\u76D2\u6279\u53F7", "text", true), field("sample_batch", "\u6837\u672C\u6279\u6B21"), field("dilution", "\u7A00\u91CA\u500D\u6570", "number", false, "\u500D")], steps: ["\u5DF2\u8BB0\u5F55\u5B9E\u9645\u8BF4\u660E\u4E66\u7248\u672C", "\u5DF2\u4FDD\u7559\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u4E0E\u677F\u4F4D", "\u5DF2\u68C0\u67E5\u80CC\u666F\u6821\u6B63\u662F\u5426\u91CD\u590D\u6267\u884C"] }) },
    { id: "builtin-bca", revision: 1, definition: cleanTemplate({ title: "BCA \u86CB\u767D\u6D4B\u5B9A\u8BB0\u5F55", description: "\u89C4\u8303\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u4E0E\u8BFB\u6570\uFF1B\u4E0D\u63D0\u4F9B\u66FF\u4EE3\u5B9E\u9645\u8BD5\u5242\u76D2\u7684\u56FA\u5B9A\u64CD\u4F5C\u6761\u4EF6\u3002", kind: "course", sections: { purpose: "\u8BB0\u5F55\u672C\u6B21\u6D4B\u5B9A\u76EE\u6807\u548C\u6837\u672C\u6765\u6E90\u3002", materials: "\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u7F13\u51B2\u6DB2\u3001\u8BD5\u5242\u6279\u53F7\u4E0E\u5B9E\u9645\u64CD\u4F5C\u65B9\u6848\u3002", procedure: "\u6309\u8BF4\u660E\u4E66\u548C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u64CD\u4F5C\uFF0C\u8BB0\u5F55\u7A7A\u767D\u3001\u6807\u51C6\u7CFB\u5217\u3001\u91CD\u590D\u5B54\u53CA\u6837\u672C\u7A00\u91CA\u3002", results: "\u4FDD\u7559\u5B9E\u9645\u8BFB\u6570\u548C\u5904\u7406\u8FC7\u7A0B\uFF0C\u8BF4\u660E\u662F\u5426\u5DF2\u5728\u4EEA\u5668\u7AEF\u6263\u9664\u7A7A\u767D\u3002", discussion: "\u8BB0\u5F55\u5E72\u6270\u56E0\u7D20\u3001\u6D4B\u5B9A\u8303\u56F4\u548C\u9700\u590D\u6D4B\u7684\u6837\u672C\u3002" }, fields: [field("sample_batch", "\u6837\u672C\u6279\u6B21", "text", true), field("standard_lot", "\u6807\u51C6\u54C1\u6279\u6B21"), field("dilution", "\u6837\u672C\u7A00\u91CA\u500D\u6570", "number", false, "\u500D")], steps: ["\u5DF2\u8BB0\u5F55\u6837\u672C\u7F13\u51B2\u6DB2", "\u5DF2\u533A\u5206\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u548C\u672A\u77E5\u6837\u672C", "\u5DF2\u4FDD\u5B58\u539F\u59CB\u8BFB\u6570"] }) }
  ];
  function templateData(payload, binding, complete = false) {
    if (!binding) return {};
    check(!payload.template_binding || JSON.stringify(payload.template_binding) === JSON.stringify(binding), "\u8BB0\u5F55\u7684\u6A21\u677F\u6765\u6E90\u4E0D\u80FD\u76F4\u63A5\u4FEE\u6539\u3002", 409);
    check(plainObject(payload.template_values ?? {}), "\u6A21\u677F\u5B57\u6BB5\u503C\u65E0\u6548\u3002");
    const values = {};
    for (const field2 of binding.definition.fields) {
      let value = payload.template_values?.[field2.key] ?? (field2.type === "checkbox" ? false : "");
      if (field2.type === "checkbox") check(typeof value === "boolean", field2.label + " \u5FC5\u987B\u662F\u52FE\u9009\u72B6\u6001\u3002");
      else {
        value = text(value, 500, field2.label).trim();
        if (value && field2.type === "number") check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value)), field2.label + " \u9700\u8981\u6709\u9650\u6570\u503C\u3002");
        if (value && field2.type === "date") {
          const parsed = new Date(value);
          check(/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value, field2.label + " \u65E5\u671F\u65E0\u6548\u3002");
        }
        if (value && field2.type === "select") check(field2.options.includes(value), field2.label + " \u4E0D\u5728\u5141\u8BB8\u9009\u9879\u4E2D\u3002");
      }
      if (complete && field2.required) check(value !== "" && value !== false, "\u5B8C\u6210\u8BB0\u5F55\u524D\u8BF7\u586B\u5199\uFF1A" + field2.label);
      values[field2.key] = value;
    }
    const checks = payload.template_checks ?? [];
    check(Array.isArray(checks) && checks.length <= binding.definition.steps.length && checks.every((value) => typeof value === "boolean"), "\u6A21\u677F\u68C0\u67E5\u9879\u65E0\u6548\u3002");
    return { template_binding: binding, template_values: values, template_checks: binding.definition.steps.map((step, index) => checks[index] ?? false) };
  }

  // src/notebook.mjs
  var limits = { title: 200, project: 120, operator: 100, body: 1e5, purpose: 2e4, materials: 2e4, procedure: 4e4, results: 4e4, discussion: 4e4, event_draft: 4e3 };
  function cleanData(payload, binding = null) {
    check(payload && typeof payload === "object" && !Array.isArray(payload), "\u7B14\u8BB0\u683C\u5F0F\u65E0\u6548\u3002");
    const data = Object.fromEntries(Object.entries(limits).map(([key2, maximum2]) => [key2, text(payload[key2] ?? "", maximum2, key2)]));
    for (const key2 of ["title", "project", "operator"]) data[key2] = data[key2].trim();
    data.title ||= "\u672A\u547D\u540D\u5B9E\u9A8C";
    data.date = payload.date || now().slice(0, 10);
    const parsedDate = new Date(data.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(data.date) && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === data.date, "\u5B9E\u9A8C\u65E5\u671F\u65E0\u6548\u3002");
    for (const [key2, options, defaultValue] of [["kind", ["course", "research", "general"], "general"], ["template", ["free", "report"], "free"], ["status", ["draft", "complete"], "draft"]]) {
      data[key2] = payload[key2] || defaultValue;
      check(options.includes(data[key2]), "\u8BB0\u5F55\u7C7B\u578B\u65E0\u6548\u3002");
    }
    check(Array.isArray(payload.tags ?? []) && (payload.tags ?? []).length <= 12, "\u6807\u7B7E\u6700\u591A 12 \u4E2A\u3002");
    data.tags = [...new Set((payload.tags ?? []).map((tag3) => text(tag3, 30, "\u6807\u7B7E", true).trim()))];
    if (payload.body_format !== void 0) {
      check(payload.body_format === "inline-images-v1", "\u56FE\u6587\u683C\u5F0F\u65E0\u6548\u3002");
      data.body_format = payload.body_format;
    }
    check(data.status !== "complete" || !data.event_draft.trim(), "\u8BF7\u5148\u63D0\u4EA4\u6216\u6E05\u7A7A\u8FC7\u7A0B\u8349\u7A3F\u3002");
    Object.assign(data, templateData(payload, binding, data.status === "complete"));
    return data;
  }
  function notebookDataMatches(entry, payload) {
    if (!entry || entry.deleted || entry.data?.status !== "draft") return false;
    try {
      return JSON.stringify(entry.data) === JSON.stringify(cleanData(payload, entry.data.template_binding ?? null));
    } catch {
      return false;
    }
  }

  // web/cloud.mjs
  document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(() => {
    const tools = [
      ["#tool-pan", Hand],
      ["#tool-undo", Undo2],
      ["#tool-redo", Redo2],
      ["#zoom-in", ZoomIn],
      ["#zoom-out", ZoomOut],
      ["#reference-minus", ZoomOut],
      ["#reference-plus", ZoomIn],
      ["#reference-fit", Focus],
      ["#reference-original", Ratio],
      ["#zoom-fit", Focus],
      ["#zoom-fit + button", Ratio],
      ["#zoom-fit + button + button", Expand],
      ["#studio-single-mode", Image2],
      ["#studio-comparison-mode", Columns2],
      [".method-toggle", SlidersHorizontal]
    ];
    for (const [selector, icon] of tools) {
      const node7 = document.querySelector(selector);
      if (!node7) continue;
      node7.title ||= node7.getAttribute("aria-label") || node7.textContent.trim();
      node7.classList.add("bench-icon");
      node7.append(createElement(icon, { "aria-hidden": "true", width: "17", height: "17", "stroke-width": "1.75" }));
    }
  }));
  window.COLORLENS = { runtime: "web", token: "", version: "2.4.0-g2" };
  window.ColorLensCsv = { parse: parseCsv };
  window.ColorLensRoi = { containsRegionPoint, insetRegion, maxRegionVertices, traceRegion, validRegion };
  window.ColorLensRegistration = { fitPhotoRegistration, projectPhotoRegion, transformPoint };
  var element10 = (id) => document.getElementById(id);
  var safe2 = (operation) => Promise.resolve().then(operation).catch((error) => window.toast ? toast(error.message, true) : alert(error.message));
  var resolveReady;
  var asset = null;
  var referenceAsset = null;
  var ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  var notify = (message) => {
    if (window.toast) toast(message);
  };
  function convertProfile(profile, pixels) {
    return new Promise((resolve, reject) => {
      const worker = new Worker("/icc-worker.js", { type: "module" });
      const done = (value) => {
        clearTimeout(timer);
        worker.terminate();
        if (value) resolve(value);
        else reject(new Error("ICC \u8F6C\u6362\u4E0D\u53EF\u7528"));
      };
      const timer = setTimeout(() => done(), 3e4);
      worker.onmessage = ({ data }) => done(data.pixels);
      worker.onerror = (event) => {
        event.preventDefault();
        done();
      };
      worker.onmessageerror = () => done();
      try {
        worker.postMessage({ profile, pixels }, [profile.buffer, pixels.buffer]);
      } catch {
        done();
      }
    });
  }
  async function loadImage(bytes, filename, simulated = false, fallback = false) {
    if (!bytes.length || bytes.length > 20 * 1048576) throw new Error("\u8BF7\u9009\u62E9 20 MB \u4EE5\u5185\u7684\u9759\u6001\u5B9E\u9A8C\u7167\u7247\u3002");
    const format3 = inspectImageFormat(bytes);
    if (!format3) throw new Error("\u53EA\u652F\u6301 JPEG\u3001PNG\u3001WebP\u3002");
    if (format3.animated) throw new Error("\u8BF7\u9009\u62E9\u9759\u6001\u56FE\u7247\uFF0C\u4E0D\u652F\u6301\u52A8\u753B\u3002");
    const plan = fallback ? { bytes, color: uncertain() } : planDecode(bytes, format3);
    let url = URL.createObjectURL(new Blob([plan.bytes], { type: format3.mime }));
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(url);
      if (plan.profile) return loadImage(bytes, filename, simulated, true);
      throw new Error("\u65E0\u6CD5\u89E3\u7801\u7167\u7247\uFF0C\u6587\u4EF6\u53EF\u80FD\u5DF2\u635F\u574F\u3002");
    }
    if (image.naturalWidth * image.naturalHeight > 32e6) {
      URL.revokeObjectURL(url);
      throw new Error("\u7167\u7247\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\uFF0C\u8BF7\u5148\u7F29\u5C0F\u3002");
    }
    const surface = document.createElement("canvas");
    surface.width = image.naturalWidth;
    surface.height = image.naturalHeight;
    try {
      const context = surface.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
      context.drawImage(image, 0, 0);
      let { data: pixels } = context.getImageData(0, 0, surface.width, surface.height);
      if (format3.mime !== "image/jpeg") {
        for (let position = 3; position < pixels.length; position += 4) {
          if (pixels[position] !== 255) throw new Error("\u56FE\u7247\u5305\u542B\u900F\u660E\u50CF\u7D20\uFF0C\u8BF7\u4F7F\u7528\u5E26\u5B8C\u6574\u80CC\u666F\u7684\u7167\u7247\u3002");
        }
      }
      if (plan.profile) {
        try {
          pixels = await convertProfile(plan.profile, pixels);
          context.putImageData(new ImageData(pixels, surface.width, surface.height), 0, 0);
          const png2 = await new Promise((resolve) => surface.toBlob(resolve, "image/png"));
          if (!png2) throw new Error("\u8F6C\u6362\u9884\u89C8\u5931\u8D25");
          URL.revokeObjectURL(url);
          url = URL.createObjectURL(png2);
          plan.color = { status: "icc-converted", verified: true, working_space: "sRGB", engine: "lcms-wasm@1.0.5", intent: "perceptual", label: "ICC \u2192 sRGB \xB7 LittleCMS" };
        } catch {
          URL.revokeObjectURL(url);
          return loadImage(bytes, filename, simulated, true);
        }
      }
      const metadata = {
        filename: filename.replaceAll("\\", "/").split("/").at(-1).slice(0, 160),
        width: surface.width,
        height: surface.height,
        sha256: await sha(bytes),
        has_icc_profile: format3.hasIcc,
        color_interpretation: plan.color.label,
        color_management: plan.color,
        ...plan.color.status === "srgb-declared" ? { source_color_space: "sRGB" } : {}
      };
      return { image_id: crypto.randomUUID(), image_url: url, image: metadata, simulated, bytes, pixels };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    } finally {
      surface.width = 0;
    }
  }
  function imagePreview({ image_id, image_url, image, simulated }) {
    return { image_id, image_url, image, simulated };
  }
  async function loadPhotoFile(file, simulated) {
    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      throw new Error("\u8BFB\u53D6\u6587\u4EF6\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002");
    }
    return loadImage(new Uint8Array(buffer), file.name, simulated);
  }
  function replaceAsset(side, next) {
    const previous = side === "reference" ? referenceAsset : asset;
    if (previous && previous !== next) URL.revokeObjectURL(previous.image_url);
    if (side === "reference") referenceAsset = next;
    else asset = next;
    return next && imagePreview(next);
  }
  async function restoreImage(id, metadata, simulated, existing) {
    if (existing?.attachment_id === id && existing.image.sha256 === metadata.sha256 && existing.simulated === simulated) return existing;
    const bytes = await getBytes(id);
    if (await sha(bytes) !== metadata.sha256) throw new Error("\u539F\u56FE\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\uFF0C\u5DF2\u505C\u6B62\u590D\u6838\u3002");
    const restored = await loadImage(bytes, metadata.filename, simulated);
    restored.attachment_id = id;
    return restored;
  }
  async function attachBase64(payload) {
    const entry = await request("/api/notebook/entry/" + payload.id);
    if (entry.revision !== payload.revision) throw new Error("\u8BB0\u5F55\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u4FDD\u7559\u8F93\u5165\u540E\u5237\u65B0\u3002");
    return (await uploadFile(entry, payload.filename, unbase64(payload.data))).entry;
  }
  var photoPixels = ({ image, pixels, simulated }) => ({ image, pixels, simulated });
  var photoMeasurement = Promise.resolve();
  async function restoreMeasurementPixels(source, returned) {
    if (source.pixels.byteLength) return;
    if (returned instanceof Uint8ClampedArray && returned.byteLength === source.image.width * source.image.height * 4) {
      source.pixels = returned;
      return;
    }
    const restored = await loadImage(source.bytes, source.image.filename, source.simulated);
    URL.revokeObjectURL(restored.image_url);
    if (restored.image.color_management.status !== source.image.color_management.status) throw new Error("\u989C\u8272\u8F6C\u6362\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u539F\u56FE\u3002");
    source.pixels = restored.pixels;
  }
  async function measureWithWorker(primary, reference, settings2) {
    const sources = reference ? [primary, reference] : [primary];
    for (const source of sources) await restoreMeasurementPixels(source);
    const input = { ...settings2, primary: photoPixels(primary), reference: reference ? photoPixels(reference) : null };
    const response = await new Promise((resolve) => {
      let worker;
      const finish = (value) => {
        worker?.terminate();
        resolve(value);
      };
      try {
        worker = new Worker("/photo-analysis-worker.js");
        worker.onmessage = ({ data }) => finish(data);
        worker.onmessageerror = () => finish(null);
        worker.onerror = (event) => {
          event.preventDefault();
          finish(null);
        };
        worker.postMessage({ ...input, returnPixels: true }, sources.map((source) => source.pixels.buffer));
      } catch {
        finish(null);
      }
    });
    for (const [index, source] of sources.entries()) await restoreMeasurementPixels(source, response?.pixels?.[index]);
    if (!response) return measurePhoto({ ...input, primary: photoPixels(primary), reference: reference ? photoPixels(reference) : null });
    if (response.error) throw new Error(response.error);
    return response.result;
  }
  function measureInBrowser(primary, reference, settings2) {
    const measurement = photoMeasurement.then(() => measureWithWorker(primary, reference, settings2));
    photoMeasurement = measurement.then(() => {
    }, () => {
    });
    return measurement;
  }
  async function cloudApi(path, payload, onProgress) {
    if (inLesson && ["/api/export", "/api/import", "/api/photo/reference", "/api/notebook/photo", "/api/restore"].includes(path))
      throw new Error("\u6559\u5B66\u4F1A\u8BDD\u4EC5\u4F7F\u7528\u5185\u7F6E\u6A21\u62DF\u56FE\uFF0C\u4E0D\u5199\u5165\u79D1\u7814\u8BB0\u5F55\u3002");
    const session = photoSession;
    function receive(next, existing) {
      if (session === photoSession) return next;
      if (next && next !== existing) URL.revokeObjectURL(next.image_url);
      throw new Error("\u5DE5\u4F5C\u6A21\u5F0F\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u7167\u7247\u3002");
    }
    if (path === "/api/demo") {
      const response = await fetch("/samples/simulated_tubes_5.png");
      if (!response.ok) throw new Error("\u6A21\u62DF\u56FE\u7247\u672A\u8F7D\u5165\u3002");
      const data = replaceAsset("primary", receive(await loadImage(new Uint8Array(await response.arrayBuffer()), "SIMULATED-tubes.png", true)));
      replaceAsset("reference", null);
      return { ...data, rois: Array.from({ length: 5 }, (_, index) => ({ id: "R" + (index + 1), label: index ? "\u6837\u672C " + (index + 1) : "\u5BF9\u7167\u7EC4", role: index ? "sample" : "control", x: 225 + index * 247 - 34, y: 410, w: 68, h: 180 })), control_id: "R1" };
    }
    if (path === "/api/import") {
      const image = payload.file ? await loadPhotoFile(payload.file, payload.simulated) : await loadImage(unbase64(payload.data), payload.filename, payload.simulated);
      const preview = replaceAsset("primary", receive(image));
      return { ...preview, keep_reference: Boolean(referenceAsset) };
    }
    if (path === "/api/photo/reference") {
      return replaceAsset("reference", receive(await loadPhotoFile(payload.file, payload.simulated)));
    }
    if (path === "/api/photo/clear-reference") return replaceAsset("reference", null);
    if (path === "/api/mark-simulated") {
      if (!asset) throw new Error("\u8BF7\u5148\u8F7D\u5165\u7167\u7247\u3002");
      asset.simulated = true;
      return { simulated: true };
    }
    if (path === "/api/analyze") {
      if (!asset || payload.image_id !== asset.image_id) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const primary = asset, comparison = payload.comparison, reference = comparison ? referenceAsset : null;
      if (comparison && reference?.image_id !== comparison.reference_id) throw new Error("\u53C2\u8003\u56FE\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const measuredRois = payload.sample_setup === void 0 ? payload.rois : photoSampleSelection(payload.sample_setup, payload.rois, payload.control_id, primary.image).measuredRois;
      const result = await measureInBrowser(primary, reference, {
        rois: measuredRois,
        controlId: payload.control_id,
        parameters: payload.parameters,
        anchors: comparison?.anchors
      });
      if (primary !== asset || comparison && reference !== referenceAsset) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const data = await request("/api/assays");
      const assay = data.assays.find((item) => item.id === (payload.assay_id || "generic"));
      if (!assay?.photo_allowed) throw new Error("\u6240\u9009\u65B9\u6CD5\u9700\u8981\u4EEA\u5668\u8BFB\u6570\uFF0C\u7167\u7247\u4E0D\u80FD\u66FF\u4EE3\u5438\u5149\u5EA6\u3002");
      if (primary !== asset || comparison && reference !== referenceAsset) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      return { ...result, assay };
    }
    if (path === "/api/notebook/attach") return attachBase64(payload);
    if (path === "/api/notebook/photo") {
      const entry = window.ColorLensNotebook.getEntry(), file = entry.attachments.find((item) => item.id === payload.attachment_id);
      if (!file) throw new Error("\u9644\u4EF6\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5B9E\u9A8C\u3002");
      const next = receive(await loadImage(await getBytes(file.id), file.filename, payload.simulated));
      next.attachment_id = file.id;
      replaceAsset("reference", null);
      return replaceAsset("primary", next);
    }
    if (path === "/api/export") {
      const primary = asset, reference = payload.comparison ? referenceAsset : null;
      if (!primary || primary.image_id !== payload.image_id) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const owner = window.COLORLENS.user?.id, linkedEntry = payload.entry_id || null;
      const uploadDescription = payload.comparison ? "\u4E24\u5F20\u539F\u56FE\u53CA\u5BF9\u7167\u56FE\u6807\u6CE8" : "\u539F\u56FE\u53CA\u6807\u6CE8\u56FE";
      if (!await window.ColorLensConfirmAction("\u4FDD\u5B58\u5230\u79C1\u6709\u8D26\u53F7", "\u786E\u8BA4\u540E\uFF0C" + uploadDescription + "\u548C\u5206\u6790\u7ED3\u679C\u5C06\u4FDD\u5B58\u5230\u4F60\u7684\u79C1\u6709\u8D26\u53F7\u3002"))
        throw new Error("\u5DF2\u53D6\u6D88\u4E0A\u4F20\uFF0C\u7167\u7247\u4ECD\u53EA\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u3002");
      if (asset !== primary || payload.comparison && referenceAsset !== reference || window.COLORLENS.user?.id !== owner || (window.ColorLensNotebook.analysisLink().entry_id || null) !== linkedEntry) throw new Error("\u7167\u7247\u6216\u6240\u5173\u8054\u7684\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u4FDD\u5B58\u3002");
      const previous = primary.pendingPhotoSave;
      let pending = previous?.owner === owner && previous?.linkedEntry === linkedEntry ? previous : null;
      const intent = JSON.stringify({ ...payload, entry_revision: void 0 });
      async function saveSnapshot() {
        onProgress?.("\u6B63\u5728\u4FDD\u5B58\u5206\u6790\u5FEB\u7167\u2026");
        const data = pending.request;
        let saved;
        try {
          saved = await request("/api/analysis/photo", data);
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && error.status !== 408) pending.request = null;
          throw error;
        }
        primary.attachment_id = data.original_attachment_id;
        if (reference) reference.attachment_id = data.reference_attachment_id;
        delete primary.pendingPhotoSave;
        return saved;
      }
      if (pending?.request && pending.intent === intent) return saveSnapshot();
      onProgress?.("\u6B63\u5728\u51C6\u5907\u7167\u7247\u548C\u6807\u6CE8\u56FE\u2026");
      const result = await cloudApi("/api/analyze", payload);
      const { annotation: annotated, thumbnail } = await window.ColorLensAnnotatedImage();
      if (!annotated) throw new Error("\u6807\u6CE8\u56FE\u751F\u6210\u5931\u8D25\u3002");
      const entryId = linkedEntry || pending?.entryId;
      let entry = entryId ? await request("/api/notebook/entry/" + entryId) : await request("/api/notebook/create", { data: { title: payload.experiment.name, tags: result.simulated ? ["\u6A21\u62DF\u6570\u636E"] : [] } });
      if (linkedEntry && entry.revision !== payload.entry_revision) {
        const matchesUpload = pending?.uploadId && entry.revision === pending.revision + 1 && entry.attachments.some((item) => item.id === pending.uploadId);
        if (!pending || pending.sourceRevision !== payload.entry_revision || entry.revision !== pending.revision && !matchesUpload) {
          throw new Error("\u5B9E\u9A8C\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\u3002\u8BF7\u6838\u5BF9\u6700\u65B0\u5B9E\u9A8C\uFF0C\u5F53\u524D\u7167\u7247\u548C\u6D4B\u91CF\u7ED3\u679C\u4ECD\u5728\u6B64\u9875\u3002");
        }
      }
      pending = { owner, linkedEntry, entryId: entry.id, sourceRevision: payload.entry_revision, revision: entry.revision, intent };
      primary.pendingPhotoSave = pending;
      async function retain(filename, bytes, hash2, label) {
        const existing = entry.attachments.find((item) => item.sha256 === hash2 && /\.(jpe?g|png|webp)$/i.test(item.filename));
        if (existing) return existing.id;
        onProgress?.("\u6B63\u5728\u4E0A\u4F20" + label + "\u2026", 0, bytes.length);
        const uploaded = await uploadFile(entry, filename, bytes, (sent, total, id) => {
          pending.uploadId = id;
          onProgress?.(sent === total ? label + "\u5DF2\u4F20\u8F93\uFF0C\u6B63\u5728\u6821\u9A8C\u2026" : "\u6B63\u5728\u4E0A\u4F20" + label + "\u2026", sent, total);
        });
        entry = uploaded.entry;
        pending.revision = entry.revision;
        pending.uploadId = null;
        return uploaded.file.id;
      }
      const originalId = await retain(primary.image.filename, primary.bytes, primary.image.sha256, result.comparison ? "\u5BF9\u7167\u539F\u56FE" : "\u539F\u59CB\u7167\u7247");
      const referenceId = result.comparison ? await retain(reference.image.filename, reference.bytes, reference.image.sha256, "\u53C2\u8003\u539F\u56FE") : null;
      const annotatedBytes = new Uint8Array(await annotated.arrayBuffer());
      const annotatedId = await retain("annotated-" + Date.now() + ".png", annotatedBytes, await sha(annotatedBytes), "\u6807\u6CE8\u56FE");
      pending.request = {
        ...payload,
        entry_id: entry.id,
        entry_revision: entry.revision,
        save_id: crypto.randomUUID().replaceAll("-", ""),
        result,
        ...thumbnail?.length <= 12e3 ? { thumbnail } : {},
        original_attachment_id: originalId,
        annotated_attachment_id: annotatedId,
        ...referenceId ? { reference_attachment_id: referenceId } : {}
      };
      return saveSnapshot();
    }
    if (path === "/api/restore") {
      const record = await request(path, payload);
      receive(null);
      if (record.analysis_type === "instrument") return record;
      const comparison = record.result.comparison;
      const original = asset, previousReference = referenceAsset;
      const primary = receive(await restoreImage(record.original_attachment_id, record.result.image, comparison?.primary_simulated ?? record.result.simulated, original), original);
      let reference = null;
      try {
        if (comparison) reference = receive(await restoreImage(record.reference_attachment_id, comparison.reference_image, comparison.reference_simulated, previousReference), previousReference);
      } catch (error) {
        if (primary !== original) URL.revokeObjectURL(primary.image_url);
        throw error;
      }
      const data = replaceAsset("primary", primary);
      const referencePreview = replaceAsset("reference", reference);
      return {
        ...data,
        ...record.photo_input,
        experiment: record.experiment,
        mode: record.mode,
        ...referencePreview ? { reference: referencePreview, anchors: comparison.anchors, registration_confirmed: true } : {}
      };
    }
    if (path === "/api/notebook/restore") {
      const owner = window.COLORLENS.user?.id;
      if (!await window.ColorLensConfirmAction("\u5BFC\u5165\u5907\u4EFD\u526F\u672C", "\u786E\u8BA4\u540E\u4F1A\u4E0A\u4F20 ZIP \u4E2D\u7684\u5B9E\u9A8C\u6587\u5B57\u3001\u539F\u4EF6\u4E0E\u6765\u6E90\u5386\u53F2\uFF0C\u5E76\u5728\u5F53\u524D\u8D26\u53F7\u521B\u5EFA\u65B0\u526F\u672C\u3002\u91CD\u590D\u5BFC\u5165\u540C\u4E00\u5907\u4EFD\u4F1A\u4EA7\u751F\u591A\u4E2A\u526F\u672C\u3002"))
        throw new Error("\u5DF2\u53D6\u6D88\u5BFC\u5165\u3002");
      if (window.COLORLENS.user?.id !== owner) throw new Error("\u5F53\u524D\u8D26\u53F7\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u5907\u4EFD\u3002");
      return importBackup(unbase64(payload.data), (message) => {
        element10("note-backup-status").textContent = message;
      });
    }
    return request(path, payload);
  }
  async function download(path, filename) {
    const status = (message) => {
      element10("note-backup-status").textContent = message;
    };
    if (path === "/api/notebook/backup") return downloadNotebook(null, filename, status);
    if (path.startsWith("/api/notebook/export/")) return downloadNotebook(path.split("/").at(-1), filename, status);
    throw new Error("\u672A\u77E5\u5BFC\u51FA\u7C7B\u578B\u3002");
  }
  window.ColorLensConfirmAction = mountActionDialog();
  var parked = { asset: null, referenceAsset: null };
  var inLesson = false;
  var photoSession = 0;
  function switchPhotoSession(lesson) {
    if (inLesson === lesson) return;
    photoSession++;
    const next = parked;
    parked = { asset, referenceAsset };
    ({ asset, referenceAsset } = next);
    inLesson = lesson;
  }
  window.ColorLensCloud = { ready, api: cloudApi, download, notebookDataMatches, mountChartInspection, switchPhotoSession };
  function dialog(id, title, html) {
    const node7 = document.createElement("dialog");
    node7.id = id;
    node7.className = "cloud-dialog";
    node7.innerHTML = `<div class="dialog-header"><h2>${title}</h2><button class="icon-button" type="button" aria-label="\u5173\u95ED"><span aria-hidden="true" class="optic-mark">\xD7</span></button></div>${html}`;
    node7.querySelector(".icon-button").onclick = () => node7.close();
    document.body.append(node7);
    return node7;
  }
  function updateCloudLabels() {
    document.querySelector("#analysis-view .page-heading h1").firstChild.textContent = "\u5B9E\u9A8C\u5206\u6790\u5DE5\u4F5C\u53F0";
    document.querySelector("#analysis-view .page-heading p").textContent = "\u7167\u7247\u989C\u8272\u6BD4\u8F83\u3001\u4EEA\u5668\u8BFB\u6570\u6574\u7406\uFF0C\u4EE5\u53CA qPCR / RT-qPCR \u8868\u8FBE\u91CF\u8BA1\u7B97\u3002";
    document.querySelector(".method-heading p").textContent = "\u4FDD\u7559\u539F\u6709 18 \u4E2A\u53C2\u8003\u6A21\u677F\u4E0E\u901A\u7528\u6BD4\u8F83\uFF0C\u65B0\u589E qPCR / RT-qPCR \u591A\u65B9\u6CD5\u5206\u6790";
    document.querySelector(".analysis-type small").textContent = "Notebook + assay references + qPCR";
    document.querySelector(".workspace-label span").textContent = "CLOUD";
    document.querySelector(".tiny-label").textContent = "\u4F60\u7684\u79C1\u6709\u8054\u7F51\u5B9E\u9A8C\u7A7A\u95F4";
    document.querySelector(".mini-badge").textContent = "V2.4 G2";
    document.querySelector(".privacy-label").textContent = "\u8D26\u53F7\u79C1\u6709 \xB7 \u4E3B\u52A8\u5206\u4EAB";
    document.querySelector(".sidebar-footer").firstChild.after(document.createTextNode("\u4E91\u7AEF\u4FDD\u5B58 \xB7 \u6D4F\u89C8\u5668\u8BA1\u7B97"));
    document.querySelector(".sidebar-footer").childNodes.forEach((node7) => {
      if (node7.nodeType === Node.TEXT_NODE && node7.textContent.includes("\u672C\u673A\u79BB\u7EBF\u5904\u7406")) node7.textContent = "";
    });
    document.querySelector(".notebook-footer span:last-child").textContent = "\u4E91\u7AEF\u79C1\u6709\u4FDD\u5B58 \xB7 AI \u6309\u6B21\u786E\u8BA4 \xB7 \u975E\u4E34\u5E8A\u7528\u9014";
    document.querySelector(".page-footer span:last-child").textContent = window.COLORLENS.version + " \xB7 \u975E\u4E34\u5E8A\u7528\u9014";
    document.querySelector("#notebook-guide-dialog .guide-warning").textContent = "\u6B63\u5F0F\u8054\u7F51\u90E8\u7F72\u7684\u7B14\u8BB0\u548C\u9644\u4EF6\u4FDD\u5B58\u5728\u72EC\u7ACB Cloudflare \u4E91\u7AEF\uFF1BV0.5 \u672C\u673A\u9A8C\u6536\u7248\u4FDD\u5B58\u5728\u5F53\u524D Windows \u7528\u6237\u7684\u72EC\u7ACB\u6D4B\u8BD5\u5E93\u3002\u8BB0\u5F55\u9ED8\u8BA4\u4EC5\u672C\u4EBA\u53EF\u89C1\u3002AI \u53EA\u53D1\u9001\u9884\u89C8\u5E76\u786E\u8BA4\u7684\u6587\u5B57\u3001\u7EDF\u8BA1\u4E0E\u5355\u72EC\u6388\u6743\u7684\u5DF2\u9009\u56FE\u7247\u3002\u4E0D\u81EA\u52A8\u53D1\u9001\u5176\u4ED6\u9644\u4EF6\u3001\u6301\u7EED\u89C6\u9891\u6216\u97F3\u9891\u3002\u4E0D\u8981\u4E0A\u4F20\u53D7\u8BD5\u8005\u8EAB\u4EFD\u3001\u4E34\u5E8A\u75C5\u5386\u6216\u672A\u83B7\u6388\u6743\u6570\u636E\u3002\u5386\u53F2\u3001\u54C8\u5E0C\u548C AI \u7ED3\u679C\u4E0D\u662F\u5408\u89C4\u7535\u5B50\u7B7E\u540D\u3002\u91CD\u8981\u8D44\u6599\u8BF7\u5B9A\u671F\u79BB\u7EBF\u5907\u4EFD\u3002";
    document.querySelectorAll("#note-backup-dialog .dialog-description").forEach((node7, index) => {
      node7.textContent = [
        "\u8054\u7F51\u7248\u4E0E\u65E7\u672C\u5730\u7248\u5206\u5F00\uFF0C\u65E7 D \u76D8\u6570\u636E\u4E0D\u4F1A\u81EA\u52A8\u4E0A\u4F20\u6216\u6539\u52A8\u3002\u5BFC\u51FA\u4EC5\u5305\u542B\u5F53\u524D\u8D26\u53F7\u8D44\u6599\uFF1BZIP \u4E2D\u53EF\u80FD\u6709\u654F\u611F\u5B9E\u9A8C\u4FE1\u606F\uFF0C\u8BF7\u59A5\u5584\u4FDD\u5B58\u3002",
        "\u652F\u6301\u955C\u6790 V0.3 / V0.4 ZIP\u3002\u5BFC\u5165\u4E3A\u65B0\u526F\u672C\uFF1A\u6B63\u6587\u56FE\u7247\u4FDD\u7559\uFF1B\u539F\u59CB\u65F6\u95F4\u7EBF\u8FFD\u52A0\u5230\u8BA8\u8BBA\uFF0C\u5386\u53F2\u3001AI \u4E0E\u539F\u5206\u6790\u4FDD\u5B58\u5728\u201C\u5BFC\u5165\u6765\u6E90\u201D\u9644\u4EF6\u4E2D\uFF0C\u4E0D\u4F2A\u88C5\u6210\u65B0\u7248\u672C\u7684\u539F\u751F\u5386\u53F2\u3002\u76F8\u540C ZIP \u91CD\u590D\u5BFC\u5165\u4F1A\u751F\u6210\u526F\u672C\uFF1B\u4E2D\u65AD\u540E\u8BF7\u68C0\u67E5\u5DF2\u5BFC\u5165\u8BB0\u5F55\u3002ZIP \u2264128 MB\u3001\u5C55\u5F00 \u2264256 MB\u3002",
        "\u8BD5\u7528\u9650\u989D\uFF1A\u6BCF\u4EBA\u9644\u4EF6 50 MB\u3001\u6587\u5B57\u4E0E\u5386\u53F2 10 MB\uFF1B\u5168\u7AD9\u9644\u4EF6 150 MB\u3001\u6587\u5B57\u4E0E\u5386\u53F2 40 MB\u3002\u8FBE\u5230\u9650\u5236\u4F1A\u62D2\u7EDD\u65B0\u5199\u5165\uFF0C\u4E0D\u81EA\u52A8\u5220\u9664\u8D44\u6599\uFF0C\u4E0D\u81EA\u52A8\u5F00\u901A\u4ED8\u8D39\u5957\u9910\u3002\u53EF\u5BFC\u51FA\u540E\u8054\u7CFB\u7BA1\u7406\u5458\u6269\u5BB9\u3002"
      ][index] || "";
    });
    element10("note-import-legacy").hidden = true;
    element10("note-backup-import").textContent = "\u5BFC\u5165\u955C\u6790 ZIP \u4E3A\u65B0\u526F\u672C";
    document.querySelector(".note-events-panel .note-hint").textContent = "\u670D\u52A1\u5668\u8BB0\u5F55\u65F6\u95F4 \xB7 \u5317\u4EAC\u65F6\u95F4\u663E\u793A";
    document.querySelector("#note-backup-dialog label").firstChild.textContent = "\u5F53\u524D\u79C1\u6709\u4E91\u7AEF\u7A7A\u95F4";
    document.querySelector("#export-dialog .saved-path-label").firstChild.textContent = "\u4E91\u7AEF\u8BB0\u5F55\u4F4D\u7F6E";
    document.querySelector("#records-dialog .dialog-description").textContent = "\u70B9\u51FB\u201C\u5728\u7EBF\u67E5\u770B\u201D\u76F4\u63A5\u9605\u8BFB\u5DF2\u4FDD\u5B58\u7ED3\u679C\uFF0C\u4E0D\u4E0B\u8F7D ZIP\u3001\u4E0D\u81EA\u52A8\u52A0\u8F7D\u539F\u56FE\u3002\u9700\u8981\u590D\u6838\u6216\u5907\u4EFD\u65F6\u518D\u4E3B\u52A8\u9009\u62E9\u3002";
  }
  function accepted(result) {
    if (window.COLORLENS.user?.id !== result.user.id) {
      window.ColorLensTutor?.close();
      window.ColorLensAiWorkspace?.reset();
      window.ColorLensSnapshotLibrary?.clear();
      requestAnimationFrame(playBrandIntro);
    }
    window.COLORLENS.token = result.csrf;
    window.COLORLENS.user = result.user;
    window.ColorLensGlasses?.onAccount(result.user);
    resolveReady();
  }
  function outputAi(container, result) {
    container.replaceChildren();
    for (const [key2, title] of Object.entries(reviewLabels(result))) {
      const value = result[key2];
      if (!value || Array.isArray(value) && !value.length) continue;
      const section = document.createElement("details");
      section.open = ["summary", "evidence", "hypotheses"].includes(key2);
      const heading = document.createElement("summary");
      heading.textContent = title;
      section.append(heading);
      if (Array.isArray(value)) {
        const list = document.createElement("ul");
        for (const item of value) {
          const row = document.createElement("li");
          row.textContent = item;
          list.append(row);
        }
        section.append(list);
      } else {
        const paragraph = document.createElement("p");
        paragraph.textContent = value;
        section.append(paragraph);
      }
      container.append(section);
    }
  }
  function aiUi() {
    mountTutor(dialog, outputAi, () => window.ColorLensLesson.readings());
    const button5 = document.createElement("button");
    button5.id = "note-ai";
    button5.className = "button primary";
    button5.textContent = "\u2727 DeepSeek AI \u5206\u6790";
    document.querySelector(".note-toolbar").prepend(button5);
    const view2 = dialog("ai-dialog", "DeepSeek \xB7 \u5B9E\u9A8C\u590D\u76D8\u52A9\u624B", `<div class="cloud-warning">AI \u4E0D\u662F\u4EEA\u5668\u3002\u7167\u7247\u4E0D\u6362\u7B97 OD / \u6D53\u5EA6\uFF0C\u6280\u672F\u91CD\u590D\u4E0D\u7B49\u4E8E\u751F\u7269\u5B66\u91CD\u590D\uFF0C\u539F\u56E0\u5206\u6790\u4EC5\u662F\u5F85\u9A8C\u8BC1\u5047\u8BBE\u3002AI \u8349\u7A3F\u5355\u72EC\u4FDD\u5B58\uFF0C\u4E0D\u81EA\u52A8\u5199\u5165\u539F\u59CB\u7B14\u8BB0\u3002</div><p class="cloud-status" id="ai-quota"></p><label>\u672C\u6B21\u9700\u8981\u4EC0\u4E48\u5E2E\u52A9<select id="ai-task"><option value="full">\u5B8C\u6574\u590D\u76D8\uFF1A\u89E3\u91CA\uFF0B\u5F02\u5E38\uFF0B\u539F\u56E0\u5047\u8BBE\uFF0B\u4E0B\u4E00\u6B65\uFF0B\u62A5\u544A\u8349\u7A3F</option><option value="interpret">\u7ED3\u679C\u89E3\u91CA</option><option value="anomaly">\u5F02\u5E38\u68C0\u67E5</option><option value="failure">\u5931\u8D25\u539F\u56E0\u5047\u8BBE</option><option value="next">\u4E0B\u4E00\u6B65\u5EFA\u8BAE</option><option value="report">\u5B9E\u9A8C\u62A5\u544A\u8349\u7A3F</option><option value="chat">\u9488\u5BF9\u5DF2\u9009 AI \u56DE\u590D\u8FFD\u95EE</option></select></label><label>\u9009\u62E9\u672C\u6B21\u5141\u8BB8\u53D1\u9001\u7684\u6587\u5B57\u5B57\u6BB5</label><div id="ai-fields" class="cloud-checks">${Object.entries({ title: "\u6807\u9898", body: "\u6B63\u6587", purpose: "\u76EE\u7684", materials: "\u6750\u6599\u8BD5\u5242", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA" }).map(([key2, title]) => `<label><input type="checkbox" value="${key2}" checked>${title}</label>`).join("")}</div><label>\u9009\u62E9\u672C\u5B9E\u9A8C\u7684\u6570\u503C\u5206\u6790\u5FEB\u7167\uFF08\u6700\u591A 3 \u4E2A\uFF09</label><div id="ai-analyses" class="cloud-checks"></div><label>\u95EE\u9898\u6216\u8865\u5145\u8BF4\u660E\uFF08\u53EF\u9009\uFF09<textarea id="ai-question" rows="3" maxlength="2000" placeholder="\u4F8B\u5982\uFF1A\u91CD\u590D\u5B54\u5DEE\u5F02\u8F83\u5927\uFF0C\u5148\u68C0\u67E5\u54EA\u4E9B\u73AF\u8282\uFF1F\u8BF7\u4E0D\u8981\u8F93\u5165\u4E2A\u4EBA\u8EAB\u4EFD\u4FE1\u606F\u3002"></textarea></label><div class="cloud-actions"><button class="button secondary" id="ai-preview" data-optic="image">1. \u9884\u89C8\u672C\u6B21\u53D1\u9001\u5185\u5BB9</button></div><pre id="ai-preview-content" hidden></pre><label class="cloud-consent"><input type="checkbox" id="ai-consent">\u6211\u786E\u8BA4\u4E0A\u65B9\u6240\u9009\u6587\u5B57\u4E0E\u7EDF\u8BA1\u53EF\u53D1\u9001\u7ED9 DeepSeek\uFF0C\u672A\u5305\u542B\u654F\u611F\u8EAB\u4EFD\u6216\u672A\u6388\u6743\u8D44\u6599\uFF1B\u672C\u6B21\u4E0D\u53D1\u9001\u7167\u7247\u3001\u5176\u4ED6\u9644\u4EF6\u3001\u5176\u4ED6\u5B9E\u9A8C\u6216\u5BC6\u7801\u3002</label><div class="cloud-actions"><button class="button primary" id="ai-send" disabled data-optic="send">2. \u786E\u8BA4\u53D1\u9001\u5E76\u5206\u6790</button><button class="button secondary" id="ai-download" hidden data-optic="export">\u4E0B\u8F7D AI \u8349\u7A3F\u4E0E\u6765\u6E90</button></div><p id="ai-status" class="cloud-status" role="status"></p><div id="ai-output" class="ai-output" hidden></div><h3>\u672C\u5B9E\u9A8C\u7684 AI \u8BB0\u5F55</h3><div id="ai-history"></div>`);
    const source = document.createElement("p");
    source.id = "ai-source";
    source.className = "cloud-status";
    view2.querySelector(".dialog-header").after(source);
    const entryLink = document.createElement("a");
    entryLink.className = "text-button ai-source-link";
    entryLink.textContent = "\u6253\u5F00\u539F\u5B9E\u9A8C";
    entryLink.hidden = true;
    source.after(entryLink);
    const steps = document.createElement("ol");
    steps.className = "ai-request-steps";
    steps.setAttribute("aria-label", "\u5206\u6790\u8FDB\u5EA6");
    steps.innerHTML = "<li>\u9009\u62E9\u8D44\u6599</li><li>\u9884\u89C8\u6388\u6743</li><li>\u5206\u6790</li><li>\u4FDD\u5B58\u8349\u7A3F</li>";
    entryLink.after(steps);
    const inputs = document.createElement("details");
    inputs.className = "ai-input-sources";
    inputs.hidden = true;
    inputs.innerHTML = "<summary>\u672C\u6B21\u5206\u6790\u6765\u6E90</summary><ul></ul>";
    element10("ai-output").before(inputs);
    const imageLabel = document.createElement("p");
    imageLabel.textContent = "\u9009\u62E9\u672C\u5B9E\u9A8C\u5141\u8BB8\u53D1\u9001\u7ED9 DeepSeek \u7684\u56FE\u7247\uFF08\u6700\u591A 3 \u5F20\uFF0C\u5355\u5F20 4 MB\u3001\u5408\u8BA1 8 MB\uFF1B\u9ED8\u8BA4\u4E0D\u9009\uFF09";
    const imageList = document.createElement("div");
    imageList.id = "ai-images";
    imageList.className = "cloud-checks";
    element10("ai-question").closest("label").before(imageLabel, imageList);
    const imageConsent = document.createElement("label");
    imageConsent.className = "cloud-consent";
    const imageCheckbox = document.createElement("input");
    imageCheckbox.type = "checkbox";
    imageCheckbox.id = "ai-image-consent";
    imageConsent.append(imageCheckbox, document.createTextNode("\u6211\u5355\u72EC\u540C\u610F\u628A\u52FE\u9009\u7684\u56FE\u7247\u539F\u6587\u4EF6\u53D1\u9001\u7ED9 DeepSeek\uFF0C\u5DF2\u68C0\u67E5\u9690\u79C1\u548C\u5B9E\u9A8C\u8D44\u6599\u6388\u6743\uFF1B\u672A\u9009\u62E9\u56FE\u7247\u65F6\u4E0D\u9700\u8981\u52FE\u9009\u3002"));
    element10("ai-consent").closest("label").before(imageConsent);
    for (const node7 of element10("ai-consent").parentElement.childNodes) if (node7.nodeType === Node.TEXT_NODE) node7.textContent = "\u6211\u786E\u8BA4\u672C\u6B21\u9884\u89C8\u7684\u6587\u5B57\u4E0E\u7EDF\u8BA1\u53EF\u4EE5\u53D1\u9001\u7ED9 DeepSeek\uFF1B\u53EA\u53D1\u9001\u672C\u6B21\u9009\u62E9\u7684\u5185\u5BB9\uFF0C\u4E0D\u53D1\u9001\u5176\u4ED6\u5B9E\u9A8C\u6216\u5BC6\u7801\u3002\u56FE\u7247\u9700\u8981\u53E6\u884C\u52FE\u9009\u6388\u6743\u3002";
    const pending = /* @__PURE__ */ new Set(), previewContent = element10("ai-preview-content"), previewButton = element10("ai-preview");
    const status = element10("ai-status"), output = element10("ai-output"), history2 = element10("ai-history");
    const centralEmpty = element10("ai-workbench-empty");
    let openSequence = 0, historySequence = 0, mode = null, currentEntry = null, previewSequence = 0, previewing = false;
    let aiPrepared = null, aiParent = null, lastAi = null, preparedContext = null, supportsImages = true;
    let sendRestriction = "\u5C1A\u672A\u786E\u8BA4\u670D\u52A1\u72B6\u6001";
    const loadingForEntry = () => pending.has(currentEntry?.id);
    const setStep = (phase) => {
      view2.dataset.aiPhase = phase;
      const current = ["selection", "preview", "running", "saved"].indexOf(phase);
      [...steps.children].forEach((step, index) => {
        if (index === current) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
      });
    };
    const invalidate = () => {
      previewSequence++;
      previewing = false;
      aiPrepared = null;
      preparedContext = null;
      element10("ai-consent").checked = false;
      imageCheckbox.checked = false;
      element10("ai-send").disabled = true;
      previewContent.hidden = true;
      previewContent.textContent = "";
      imageConsent.hidden = true;
      element10("ai-consent").parentElement.hidden = true;
      if (!loadingForEntry()) {
        previewButton.disabled = false;
        setStep("selection");
      }
    };
    for (const id of ["ai-task", "ai-fields", "ai-analyses", "ai-images", "ai-question"]) element10(id).addEventListener("input", invalidate);
    const updateConsent = () => {
      const restricted = Boolean(sendRestriction);
      element10("ai-consent").disabled = imageCheckbox.disabled = restricted;
      element10("ai-send").disabled = restricted || !aiPrepared || !element10("ai-consent").checked || Boolean(aiPrepared.image_ids.length && !imageCheckbox.checked) || loadingForEntry();
    };
    element10("ai-consent").onchange = updateConsent;
    imageCheckbox.onchange = updateConsent;
    function selected(entry) {
      return { id: entry.id, revision: entry.revision, task: element10("ai-task").value, fields: [...element10("ai-fields").querySelectorAll("input:checked")].map((input) => input.value), analysis_ids: [...element10("ai-analyses").querySelectorAll("input:checked")].map((input) => input.value), image_ids: [...imageList.querySelectorAll("input:checked")].map((input) => input.value), question: element10("ai-question").value, parent_id: element10("ai-task").value === "chat" ? aiParent : null };
    }
    function renderSources(run) {
      const rows2 = [`\u5B9E\u9A8C\u8BB0\u5F55\u7248\u672C ${run.revision}`, `\u8BF7\u6C42\u6458\u8981 ${run.input_hash}`];
      const sources = run.sources;
      if (sources) {
        const names = { title: "\u6807\u9898", body: "\u6B63\u6587", purpose: "\u76EE\u7684", materials: "\u6750\u6599\u8BD5\u5242", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA" };
        if (sources.fields.length) rows2.push("\u5B9E\u9A8C\u5B57\u6BB5 \xB7 " + sources.fields.map((key2) => names[key2] || key2).join("\u3001"));
        rows2.push(...sources.analyses.map((id) => "\u6570\u503C\u5FEB\u7167 \xB7 " + id));
        rows2.push(...sources.images.map((filename) => "\u56FE\u7247 \xB7 " + filename));
      }
      inputs.querySelector("ul").replaceChildren(...rows2.map((value) => {
        const item = document.createElement("li");
        item.textContent = value;
        return item;
      }));
      inputs.hidden = false;
    }
    async function historyAi(entry) {
      const ticket = ++historySequence, result = await request("/api/ai/list", { id: entry.id });
      if (currentEntry !== entry || ticket !== historySequence) return;
      history2.replaceChildren();
      for (const run of result.items) {
        const row = document.createElement("article");
        row.className = "ai-run";
        const title = document.createElement("strong");
        title.textContent = run.status === "complete" ? "AI \u8349\u7A3F" : run.status === "failed" ? "\u8C03\u7528\u5931\u8D25" : "\u8BF7\u6C42\u5904\u7406\u4E2D / \u4E2D\u65AD\uFF08\u8BF7\u52FF\u7ACB\u5373\u91CD\u590D\u4ED8\u8D39\u8BF7\u6C42\uFF09";
        const meta = document.createElement("small");
        meta.textContent = `${run.model} \xB7 \u539F\u8BB0\u5F55\u7248\u672C ${run.revision} \xB7 ${run.created_at} \xB7 \u8F93\u5165 ${run.input_hash.slice(0, 12)}`;
        row.append(title, meta);
        if (run.result) {
          const stored = JSON.parse(run.result);
          meta.textContent += " \xB7 " + usageLabel(stored);
          if (stored.structured_report) title.textContent = "\u5B9E\u9A8C\u62A5\u544A \xB7 AI \u8349\u7A3F";
          if (stored.partial) title.textContent = "AI \u8349\u7A3F \xB7 \u4EC5\u5C55\u793A\u90E8\u5206\u5185\u5BB9";
        }
        if (run.status === "complete") {
          const show = document.createElement("button");
          show.className = "text-button";
          show.textContent = "\u67E5\u770B\u5E76\u8FFD\u95EE";
          show.onclick = () => {
            if (loadingForEntry()) return;
            displayRun({ ...run, entry_id: entry.id, result: JSON.parse(run.result) });
            element10("ai-task").value = "chat";
            element10("ai-task").dispatchEvent(new Event("change"));
            invalidate();
            status.textContent = "\u5DF2\u9009\u4E0A\u4E00\u6761 AI \u56DE\u590D\u4F5C\u4E3A\u8FFD\u95EE\u4E0A\u4E0B\u6587\u3002\u8BF7\u9884\u89C8\u4E0B\u4E00\u6B21\u53D1\u9001\u5185\u5BB9\u3002";
          };
          row.append(show);
        } else if (run.status === "failed") {
          const error = document.createElement("p");
          try {
            error.textContent = JSON.parse(run.result).error;
          } catch {
            error.textContent = "\u8C03\u7528\u5931\u8D25\uFF0C\u539F\u8BB0\u5F55\u672A\u4FEE\u6539\u3002";
          }
          row.append(error);
        }
        history2.append(row);
      }
    }
    function displayRun(run, context) {
      lastAi = context ? { ...run, sources: {
        fields: Object.keys(context.record),
        analyses: context.analyses.map((item) => item.id),
        images: (context.images || []).map((item) => item.filename)
      } } : run;
      aiParent = run.id;
      outputAi(output, run.result);
      renderSources(lastAi);
      output.hidden = false;
      element10("ai-download").hidden = false;
      reviewTools(output, lastAi, () => {
        if (loadingForEntry()) return;
        invalidate();
        aiParent = null;
        const task = element10("ai-task");
        task.value = run.result.structured_report ? "report" : run.task === "chat" ? "interpret" : run.task;
        task.dispatchEvent(new Event("change"));
        for (const box of element10("ai-fields").querySelectorAll("input")) box.checked = lastAi.sources.fields.includes(box.value);
        for (const box of element10("ai-analyses").querySelectorAll("input")) box.checked = lastAi.sources.analyses.includes(box.value);
        for (const box of imageList.querySelectorAll("input")) box.checked = false;
        element10("ai-question").value = "";
        status.textContent = "\u6309\u5F53\u524D\u8BB0\u5F55\u7248\u672C\u91CD\u65B0\u751F\u6210\u3002\u8BF7\u590D\u6838\u5B57\u6BB5\u3001\u5FEB\u7167\uFF0C\u6309\u9700\u91CD\u65B0\u9009\u62E9\u56FE\u7247\u548C\u95EE\u9898\uFF0C\u518D\u9884\u89C8\u6388\u6743\u3002";
        (view2.querySelector(".liquid-task-choice [role=combobox]") || task).focus();
      }, status);
    }
    function renderImages(entry) {
      imageList.replaceChildren();
      if (!supportsImages) {
        imageLabel.hidden = true;
        imageList.textContent = "\u5F53\u524D\u6A21\u578B\u652F\u6301\u6587\u5B57\u548C\u6570\u503C\u5206\u6790\u3002\u56FE\u7247\u5206\u6790\u9700\u7531\u7BA1\u7406\u5458\u914D\u7F6E\u89C6\u89C9\u6A21\u578B\u3002";
        return;
      }
      imageLabel.hidden = false;
      for (const item of entry.attachments.filter((file) => /\.(jpe?g|png|webp)$/i.test(file.filename))) {
        const label = document.createElement("label"), checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = item.id;
        label.append(checkbox, document.createTextNode(item.filename + " \xB7 " + (item.size / 1048576).toFixed(2) + " MB"));
        imageList.append(label);
      }
      if (!imageList.childElementCount) imageList.textContent = "\u8FD9\u6761\u5B9E\u9A8C\u6682\u65E0\u56FE\u7247\u9644\u4EF6\u3002";
    }
    async function quota(entry) {
      sendRestriction = "\u5C1A\u672A\u786E\u8BA4\u670D\u52A1\u72B6\u6001";
      updateConsent();
      const result = await request("/api/ai/status", {});
      if (currentEntry !== entry) return;
      sendRestriction = !result.configured ? "\u5C1A\u672A\u914D\u7F6E\u5BC6\u94A5" : result.user_used >= result.user_limit || result.global_used >= result.global_limit ? "\u4ECA\u65E5\u989D\u5EA6\u5DF2\u7528\u5B8C" : "";
      updateConsent();
      element10("ai-quota").textContent = `${result.model} \xB7 \u5F53\u524D\u8D26\u53F7\u4ECA\u65E5 ${result.user_used}/${result.user_limit} \u6B21 \xB7 \u5168\u7AD9 ${result.global_used}/${result.global_limit} \u6B21\uFF08UTC \u65E5\u671F\uFF09${sendRestriction ? " \xB7 " + sendRestriction + "\uFF0C\u4EC5\u53EF\u9884\u89C8" : ""}`;
      const available = result.supports_images !== false;
      if (supportsImages !== available) {
        if (!available && imageList.querySelector("input:checked")) invalidate();
        supportsImages = available;
        renderImages(entry);
      }
    }
    function close(expectedMode) {
      if (expectedMode && mode !== expectedMode) return;
      openSequence++;
      if (view2.open) view2.close();
      mode = null;
      currentEntry = null;
      aiParent = null;
      lastAi = null;
      invalidate();
      centralEmpty.hidden = false;
      output.replaceChildren();
      history2.replaceChildren();
      inputs.querySelector("ul").replaceChildren();
      imageList.replaceChildren();
      element10("ai-analyses").replaceChildren();
      source.textContent = "";
      status.textContent = "";
      element10("ai-question").value = "";
    }
    const waiting = "\u6B63\u5728\u8BF7\u6C42 DeepSeek\uFF0C\u56DE\u590D\u5B8C\u6210\u540E\u5C06\u4FDD\u5B58\u4E3A\u8349\u7A3F\u3002";
    async function open(inlineId, snapshotId, initialTask = "full") {
      close();
      const ticket = openSequence;
      mode = inlineId ? "inline" : "modal";
      try {
        await window.ColorLensNotebook.flush();
        if (ticket !== openSequence) return;
        const entry = inlineId ? await request("/api/notebook/entry/" + inlineId) : window.ColorLensNotebook.getEntry();
        if (ticket !== openSequence) return;
        if (!entry || entry.deleted) throw new Error("\u8BF7\u9009\u62E9\u4E00\u6761\u53EF\u4EE5\u67E5\u770B\u7684\u5B9E\u9A8C\u3002");
        if (snapshotId && !entry.analyses.some((item) => item.record_id === snapshotId)) throw new Error("\u6B64\u5FEB\u7167\u65E0\u6CD5\u5728\u5F53\u524D\u5B9E\u9A8C\u4E2D\u67E5\u770B\u3002");
        currentEntry = entry;
        view2.dataset.inline = String(Boolean(inlineId));
        entryLink.href = "#entry/" + entry.id;
        entryLink.hidden = !inlineId;
        const host = element10("ai-workbench");
        if (inlineId) {
          host.append(view2);
          centralEmpty.hidden = true;
        } else document.body.append(view2);
        inputs.hidden = true;
        source.textContent = "\u5F53\u524D\u5B9E\u9A8C\uFF1A" + entry.data.title + " \xB7 \u7248\u672C " + entry.revision;
        output.hidden = true;
        element10("ai-download").hidden = true;
        element10("ai-task").value = snapshotId ? "interpret" : initialTask;
        element10("ai-task").dispatchEvent(new Event("change"));
        status.textContent = loadingForEntry() ? waiting : "\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u72B6\u6001\u548C\u8349\u7A3F\u5386\u53F2\u2026";
        setStep(loadingForEntry() ? "running" : "selection");
        element10("ai-quota").textContent = "";
        previewButton.disabled = true;
        for (const field2 of element10("ai-fields").querySelectorAll("input")) field2.checked = !snapshotId || field2.value === "title";
        for (const item of entry.analyses) {
          const label = document.createElement("label"), checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.value = item.record_id;
          checkbox.checked = item.record_id === snapshotId;
          label.append(checkbox, document.createTextNode(item.record_id.slice(0, 12) + " \xB7 " + item.created_at.slice(0, 10)));
          element10("ai-analyses").append(label);
        }
        supportsImages = true;
        renderImages(entry);
        if (inlineId) view2.show();
        else view2.showModal();
        const initialMessage = status.textContent;
        const results = await Promise.allSettled([quota(entry), historyAi(entry)]);
        if (ticket !== openSequence || status.textContent !== initialMessage || loadingForEntry()) return;
        const failure = results.find((result) => result.status === "rejected");
        status.textContent = failure ? "\u670D\u52A1\u6216\u5386\u53F2\u8BFB\u53D6\u5931\u8D25\uFF1A" + failure.reason.message + "\u3002\u53EF\u5173\u95ED\u540E\u91CD\u8BD5\u3002" : sendRestriction ? "\u4EC5\u53EF\u9884\u89C8\uFF0C\u672A\u53D1\u9001\u8D44\u6599\u3002" : "\u9009\u62E9\u5185\u5BB9\u540E\u5148\u9884\u89C8\uFF0C\u518D\u6388\u6743\u53D1\u9001\u3002";
      } catch (error) {
        if (ticket === openSequence) throw error;
      } finally {
        if (ticket === openSequence) previewButton.disabled = loadingForEntry() || previewing;
      }
    }
    button5.onclick = () => safe2(() => open());
    element10("ai-preview").onclick = async () => {
      if (previewing || loadingForEntry() || !currentEntry) return;
      invalidate();
      const ticket = previewSequence, active = currentEntry;
      previewing = true;
      previewButton.disabled = true;
      status.textContent = "\u6B63\u5728\u6574\u7406\u672C\u6B21\u53D1\u9001\u7684\u8D44\u6599\u2026";
      try {
        await window.ColorLensNotebook.flush();
        if (ticket !== previewSequence) return;
        const entry = await request("/api/notebook/entry/" + active.id);
        if (ticket !== previewSequence) return;
        const payload = selected(entry), prepared = await request("/api/ai/preview", payload);
        if (ticket !== previewSequence) return;
        aiPrepared = { ...payload, preview_hash: prepared.preview_hash };
        preparedContext = prepared.context;
        previewContent.textContent = JSON.stringify(prepared.context, null, 2);
        previewContent.hidden = false;
        imageConsent.hidden = !!sendRestriction || !aiPrepared.image_ids.length;
        element10("ai-consent").parentElement.hidden = !!sendRestriction;
        updateConsent();
        setStep("preview");
        element10("ai-status").textContent = sendRestriction ? `\u4EC5\u9884\u89C8 \xB7 ${sendRestriction}\uFF0C\u672A\u53D1\u9001\u8D44\u6599\u3002` : "\u5DF2\u6574\u7406\u672C\u6B21\u53D1\u9001\u7684\u4E0A\u4E0B\u6587\uFF0C\u8BF7\u6838\u5BF9\u5E76\u52FE\u9009\u6388\u6743\u3002";
      } catch (error) {
        if (ticket === previewSequence) element10("ai-status").textContent = error.message;
      } finally {
        if (ticket === previewSequence) {
          previewing = false;
          element10("ai-preview").disabled = false;
        }
      }
    };
    element10("ai-send").onclick = async () => {
      if (!currentEntry || sendRestriction || element10("ai-send").disabled || !aiPrepared || loadingForEntry()) return;
      const id = currentEntry.id, account = window.COLORLENS.user?.id, context = preparedContext;
      const payload = { ...aiPrepared, consent: true, image_consent: imageCheckbox.checked };
      const stillSelected = () => currentEntry?.id === id && window.COLORLENS.user?.id === account;
      pending.add(id);
      invalidate();
      previewButton.disabled = true;
      setStep("running");
      status.textContent = waiting;
      try {
        const run = await request("/api/ai/run", payload);
        if (stillSelected()) {
          displayRun(run, context);
          setStep("saved");
          status.textContent = `${run.result.partial ? "\u5DF2\u4FDD\u5B58\u53EF\u590D\u6838\u7684\u7247\u6BB5" : "AI \u8349\u7A3F\u5DF2\u72EC\u7ACB\u4FDD\u5B58"} \xB7 ${run.model} \xB7 \u539F\u8BB0\u5F55\u7248\u672C ${run.revision}\u3002\u8BF7\u4EBA\u5DE5\u6838\u5BF9\u3002`;
        }
      } catch (error) {
        if (stillSelected()) {
          setStep("selection");
          status.textContent = error.message;
        }
      } finally {
        pending.delete(id);
        if (stillSelected()) {
          previewButton.disabled = false;
          await Promise.allSettled([quota(currentEntry), historyAi(currentEntry), mode === "inline" && window.ColorLensAiWorkspace.refreshService()]);
        }
      }
    };
    view2.addEventListener("cancel", (event) => {
      event.preventDefault();
      close();
    });
    view2.querySelector(".icon-button").onclick = () => {
      const wasInline = mode === "inline";
      close();
      if (wasInline) element10("ai-entry-open").focus();
    };
    element10("ai-download").onclick = () => {
      if (lastAi) saveBlob(new Blob([JSON.stringify({ notice: "AI \u8349\u7A3F\uFF0C\u975E\u539F\u59CB\u5B9E\u9A8C\u7ED3\u8BBA\uFF1B\u8BF7\u4EBA\u5DE5\u6838\u5BF9\u3002", ...lastAi }, null, 2)], { type: "text/plain;charset=utf-8" }), "ColorLens-AI-" + lastAi.id + ".txt");
    };
    view2.querySelector(".dialog-header h2").id = "ai-dialog-title";
    view2.setAttribute("aria-labelledby", "ai-dialog-title");
    return { openInline: open, close };
  }
  function shareUi() {
    const button5 = document.createElement("button");
    button5.id = "note-share";
    button5.className = "button secondary";
    button5.textContent = "\u53EA\u8BFB\u5206\u4EAB";
    document.getElementById("note-tool-list").append(button5);
    const view2 = dialog("share-dialog", "\u4E3B\u52A8\u5206\u4EAB \xB7 \u53EF\u64A4\u9500\u5FEB\u7167", `<p class="cloud-warning">\u94FE\u63A5\u6301\u6709\u8005\u53EF\u4EE5\u67E5\u770B\u672C\u6B21\u7B14\u8BB0\u4E0E\u5168\u90E8\u539F\u59CB\u9644\u4EF6\u3002\u94FE\u63A5\u53EF\u80FD\u88AB\u8F6C\u53D1\uFF0C\u64A4\u9500\u4E5F\u4E0D\u80FD\u6536\u56DE\u5DF2\u7ECF\u4E0B\u8F7D\u7684\u526F\u672C\u3002\u4E0D\u542B AI \u8349\u7A3F\u3001\u4FEE\u6539\u5386\u53F2\u6216\u5176\u4ED6\u5B9E\u9A8C\uFF1B\u521B\u5EFA\u540E\u4E0D\u968F\u6B63\u6587\u66F4\u65B0\u3002\u786E\u8BA4\u6709\u6743\u5206\u4EAB\u540E\u518D\u7EE7\u7EED\u3002</p><label>\u6709\u6548\u65F6\u95F4<select id="share-days"><option value="1">1 \u5929</option><option value="7" selected>7 \u5929</option><option value="30">30 \u5929</option></select></label><label class="cloud-consent"><input type="checkbox" id="share-consent">\u6211\u6709\u6743\u5206\u4EAB\u6B64\u8BB0\u5F55\u53CA\u5176\u5168\u90E8\u9644\u4EF6\uFF0C\u5DF2\u68C0\u67E5\u654F\u611F\u4FE1\u606F\u3002</label><button class="button primary" id="share-create">\u751F\u6210\u53EA\u8BFB\u94FE\u63A5</button><pre id="share-output" hidden></pre><div id="share-list"></div><p id="share-status" role="status"></p>`);
    async function list() {
      const entry = window.ColorLensNotebook.getEntry(), result = await request("/api/shares/list", { id: entry.id });
      const target = element10("share-list");
      target.replaceChildren();
      for (const item of result.items) {
        const row = document.createElement("div");
        row.className = "cloud-share-row";
        const text2 = document.createElement("span");
        text2.textContent = item.id.slice(0, 8) + " \xB7 " + (item.revoked ? "\u5DF2\u64A4\u9500" : item.expires * 1e3 < Date.now() ? "\u5DF2\u8FC7\u671F" : "\u6709\u6548\u81F3 " + new Date(item.expires * 1e3).toLocaleString());
        row.append(text2);
        if (!item.revoked && item.expires * 1e3 > Date.now()) {
          const revoke = document.createElement("button");
          revoke.className = "text-button danger";
          revoke.textContent = "\u64A4\u9500";
          revoke.onclick = () => safe2(async () => {
            await request("/api/shares/revoke", { id: entry.id, share_id: item.id });
            await list();
          });
          row.append(revoke);
        }
        target.append(row);
      }
    }
    button5.onclick = () => safe2(async () => {
      await window.ColorLensNotebook.flush();
      element10("share-consent").checked = false;
      element10("share-output").hidden = true;
      await list();
      view2.showModal();
    });
    element10("share-create").onclick = () => safe2(async () => {
      if (!element10("share-consent").checked) throw new Error("\u8BF7\u5148\u786E\u8BA4\u5206\u4EAB\u6743\u9650\u4E0E\u9644\u4EF6\u5185\u5BB9\u3002");
      const entry = window.ColorLensNotebook.getEntry(), result = await request("/api/shares/create", { id: entry.id, revision: entry.revision, days: Number(element10("share-days").value) });
      element10("share-output").textContent = location.origin + "/share#" + result.token;
      element10("share-output").hidden = false;
      await list();
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelector(".topbar-right").prepend(motionButton());
    mountMotionSettings();
    updateCloudLabels();
    window.ColorLensCloud.loadStorage = mountWorkspacePages();
    window.ColorLensSnapshotLibrary = mountSnapshotLibrary();
    const snapshots = mountAnalysisView();
    window.ColorLensCloud.openRecord = snapshots.open;
    window.ColorLensCloud.closeRecord = snapshots.clear;
    window.ColorLensQpcr = mountQpcr();
    window.ColorLensElisa = mountElisa();
    window.ColorLensTemplates = mountTemplates();
    window.ColorLensTeams = mountTeams();
    window.ColorLensSamples = mountSamples();
    window.ColorLensInventory = mountInventory();
    window.ColorLensEquipment = mountEquipment();
    window.ColorLensCollaboration = mountCollaboration();
    mountInteroperability();
    window.ColorLensAiWorkspace = mountAiWorkspace();
    window.ColorLensGlasses = mountGlasses();
    window.ColorLensAiWorkspace.connect(aiUi());
    shareUi();
    mountAccounts(accepted);
    const footer = document.querySelector(".page-footer");
    footer.parentElement.append(footer);
    document.addEventListener("click", (event) => {
      const link = event.target.closest('a[href^="/api/download/"]');
      if (!link || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      safe2(async () => {
        notify("\u6B63\u5728\u6821\u9A8C\u5E76\u6253\u5305\u5206\u6790\u5FEB\u7167\u2026");
        await downloadAnalysis(link.getAttribute("href").split("/").at(-1));
        notify("ZIP \u5DF2\u4EA4\u7ED9\u6D4F\u89C8\u5668\u4E0B\u8F7D\u3002");
      });
    });
  });
})();
