/**
 * The script in front of every page on the phone, as text. The frame of a page can reach nothing, so this script
 * takes over whatever leads out of a page and hands it to the app: links, forms, fetch, XMLHttpRequest, EventSource,
 * WebSocket, pictures. It is text because it runs in the frame and not here.
 */
export const BRIDGE = String.raw`function (start) {
  'use strict';
  var app = window.parent, own = document.currentScript, count = 0, waits = {}, moving = {};
  if (own) own.remove();

  function tell(kind, what) {
    what = what || {};
    what.kind = kind;
    what.token = start.token;
    app.postMessage(what, '*');
  }
  // First of all listeners, so that the page never sees these messages.
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== app || !d || d.token !== start.token) return;
    e.stopImmediatePropagation();
    if (waits[d.id]) waits[d.id](d);
  });
  function letters(buffer) {
    var list = new Uint8Array(buffer), out = '';
    for (var i = 0; i < list.length; i += 8192) out += String.fromCharCode.apply(null, list.subarray(i, i + 8192));
    return out;
  }
  function list(text) {
    return Uint8Array.from(text, function (c) { return c.charCodeAt(0); });
  }
  function words(text) {
    return new TextDecoder().decode(list(text));
  }

  // Where the page is

  var at = new URL(start.address);
  function go(to) { tell('go', { address: String(to) }); }
  function jump(hash) {
    at.hash = hash;
    var name = decodeURIComponent(at.hash.slice(1)), there = name && (document.getElementById(name) || document.getElementsByName(name)[0]);
    if (there) there.scrollIntoView();
    else window.scrollTo(0, 0);
    window.dispatchEvent(new Event('hashchange'));
  }
  var place = {
    assign: go,
    replace: function (to) { tell('go', { address: String(to), replace: true }); },
    reload: function () { tell('reload'); },
    toString: function () { return at.href; }
  };
  ['protocol', 'host', 'hostname', 'port', 'origin', 'pathname', 'search', 'hash'].forEach(function (k) {
    Object.defineProperty(place, k, {
      get: function () { return at[k]; },
      set: function (v) {
        if (k === 'hash') return jump(v);
        var next = new URL(at.href);
        next[k] = v;
        go(next.href);
      }
    });
  });
  Object.defineProperty(place, 'href', { get: function () { return at.href; }, set: go });
  Object.defineProperty(window, 'phoneLocation', { get: function () { return place; }, set: go });
  function silent(state, title, to) { if (to != null) at = new URL(to, at.href); }
  History.prototype.back = function () { tell('back'); };
  History.prototype.forward = function () {};
  History.prototype.go = function (n) { if (n < 0) tell('back'); else if (!n) tell('reload'); };
  History.prototype.pushState = History.prototype.replaceState = silent;

  // Asking

  function ask(address, how, done) {
    var id = ++count;
    waits[id] = function (d) { delete waits[id]; done(d); };
    how.id = id;
    how.address = address;
    tell('ask', how);
    return id;
  }
  function stop(id) {
    delete waits[id];
    delete moving[id];
    tell('stop', { id: id });
  }
  /** A body of any kind as bytes, with the header that belongs to it. */
  function packed(method, headers, body) {
    var r = new Request(start.address, { method: method, headers: headers, body: body == null ? undefined : body });
    return r.arrayBuffer().then(function (b) { return { method: r.method, headers: Array.from(r.headers), body: letters(b) }; });
  }
  function bare(status) { return status < 200 || status === 204 || status === 205 || status === 304; }

  window.fetch = function (to, how) {
    var old = to instanceof Request ? to : null, address = old ? old.url : String(to);
    how = how || {};
    var signal = how.signal || (old && old.signal);
    var body = how.body != null || !old || /^(GET|HEAD)$/.test(old.method) ? Promise.resolve(how.body) : old.clone().arrayBuffer();
    return body.then(function (b) { return packed(how.method || (old && old.method) || 'GET', how.headers || (old ? old.headers : undefined), b); }).then(function (q) {
      return new Promise(function (ok, no) {
        function gone() { stop(id); no(new DOMException('The user aborted a request.', 'AbortError')); }
        if (signal && signal.aborted) return no(new DOMException('The user aborted a request.', 'AbortError'));
        var id = ask(address, q, function (d) {
          if (signal) signal.removeEventListener('abort', gone);
          if (d.trouble) return no(new TypeError('Failed to fetch'));
          var headers = new Headers();
          d.headers.forEach(function (h) { try { headers.append(h[0], h[1]); } catch (e) {} });
          var answer = new Response(bare(d.status) ? null : list(d.body), { status: bare(d.status) && d.status < 200 ? 200 : d.status, statusText: d.reason, headers: headers });
          Object.defineProperty(answer, 'url', { value: d.address });
          ok(answer);
        });
        if (signal) signal.addEventListener('abort', gone);
      });
    });
  };

  /** Calls onload and whoever listens for load. */
  function fire(who, e) {
    var own = who['on' + e.type];
    if (typeof own === 'function') own.call(who, e);
    who.dispatchEvent(e);
  }
  function numbers(kind, names) {
    names.forEach(function (n, i) {
      Object.defineProperty(kind, n, { value: i });
      Object.defineProperty(kind.prototype, n, { value: i });
    });
  }

  class PhoneRequest extends EventTarget {
    constructor() {
      super();
      this.readyState = 0;
      this.status = 0;
      this.statusText = this.responseText = this.responseURL = this.responseType = '';
      this.response = '';
      this.responseXML = null;
      this.timeout = 0;
      this.withCredentials = false;
      this.upload = new EventTarget();
      this._ = {};
    }
    _to(state) {
      this.readyState = state;
      fire(this, new Event('readystatechange'));
    }
    open(method, address, later) {
      if (later === false) {
        tell('sync');
        throw new DOMException('This phone cannot wait for an answer in the middle of a script.', 'InvalidAccessError');
      }
      if (this._.id) stop(this._.id);
      this._ = { method: String(method).toUpperCase(), address: String(address), headers: [], got: null };
      this.status = 0;
      this._to(1);
    }
    setRequestHeader(name, value) { this._.headers.push([name, String(value)]); }
    overrideMimeType() {}
    getResponseHeader(name) { return this._.got ? this._.got.get(name) : null; }
    getAllResponseHeaders() { return this._.got ? Array.from(this._.got).map(function (h) { return h[0] + ': ' + h[1] + '\r\n'; }).join('') : ''; }
    _end(type) {
      this._to(4);
      fire(this, new ProgressEvent(type));
      fire(this, new ProgressEvent('loadend'));
    }
    abort() {
      var mine = this._;
      this._ = {};
      if (mine.id) stop(mine.id);
      this.status = 0;
      if (mine.sent && this.readyState < 4) this._end('abort');
      this.readyState = 0;
    }
    send(body) {
      var me = this, mine = this._;
      mine.sent = true;
      fire(me, new ProgressEvent('loadstart'));
      packed(mine.method, mine.headers, /^(GET|HEAD)$/.test(mine.method) ? undefined : body).then(function (q) {
        if (me._ !== mine) return;
        var late = me.timeout && setTimeout(function () {
          stop(mine.id);
          mine.id = 0;
          me._end('timeout');
        }, me.timeout);
        mine.id = ask(mine.address, q, function (d) {
          clearTimeout(late);
          mine.id = 0;
          if (d.trouble) return me._end('error');
          mine.got = new Headers();
          d.headers.forEach(function (h) { try { mine.got.append(h[0], h[1]); } catch (e) {} });
          me.status = d.status;
          me.statusText = d.reason;
          me.responseURL = d.address;
          me._to(2);
          me._to(3);
          var kind = me.responseType;
          if (kind === '' || kind === 'text') me.response = me.responseText = words(d.body);
          else if (kind === 'arraybuffer') me.response = list(d.body).buffer;
          else if (kind === 'blob') me.response = new Blob([list(d.body)], { type: mine.got.get('content-type') || '' });
          else if (kind === 'json') try { me.response = JSON.parse(words(d.body)); } catch (e) { me.response = null; }
          me._end('load');
        });
      });
    }
  }
  numbers(PhoneRequest, ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE']);
  window.XMLHttpRequest = PhoneRequest;

  class PhoneEvents extends EventTarget {
    constructor(address) {
      super();
      var me = this, id = (this._ = ++count);
      this.url = new URL(address, at.href).href;
      this.readyState = 0;
      waits[id] = function (d) {
        if (d.what === 'open') {
          me.readyState = 1;
          fire(me, new Event('open'));
        } else if (d.what === 'lost') {
          me.readyState = d.over ? 2 : 0;
          if (d.over) delete waits[id];
          fire(me, new Event('error'));
        } else fire(me, new MessageEvent(d.type, { data: words(d.data), lastEventId: d.last || '', origin: at.origin }));
      };
      tell('events', { id: id, address: String(address) });
    }
    close() {
      this.readyState = 2;
      stop(this._);
    }
  }
  numbers(PhoneEvents, ['CONNECTING', 'OPEN', 'CLOSED']);
  window.EventSource = PhoneEvents;

  class PhoneSocket extends EventTarget {
    constructor(address) {
      super();
      var me = this, id = (this._ = ++count);
      this.url = String(address);
      this.readyState = 0;
      this.binaryType = 'blob';
      this.protocol = this.extensions = '';
      this.bufferedAmount = 0;
      waits[id] = function (d) {
        if (d.what === 'open') {
          me.readyState = 1;
          fire(me, new Event('open'));
        } else if (d.what === 'closed') {
          delete waits[id];
          me.readyState = 3;
          if (!d.clean) fire(me, new Event('error'));
          fire(me, new CloseEvent('close', { wasClean: d.clean, code: d.clean ? 1000 : 1006 }));
        } else fire(me, new MessageEvent('message', { data: !d.binary ? words(d.data) : me.binaryType === 'arraybuffer' ? list(d.data).buffer : new Blob([list(d.data)]), origin: at.origin }));
      };
      tell('dial', { id: id, address: this.url });
    }
    send(data) {
      var id = this._;
      if (this.readyState === 0) throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", 'InvalidStateError');
      if (this.readyState > 1) return;
      if (typeof data === 'string') tell('say', { id: id, data: letters(new TextEncoder().encode(data)), binary: false });
      else new Response(data).arrayBuffer().then(function (b) { tell('say', { id: id, data: letters(b), binary: true }); });
    }
    close() {
      if (this.readyState > 1) return;
      this.readyState = 2;
      tell('hang', { id: this._ });
    }
  }
  numbers(PhoneSocket, ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']);
  window.WebSocket = PhoneSocket;
  // This one talks past all rules of a page.
  try { delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; } catch (e) {}

  // What the page keeps

  function box(name, data) {
    var own = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) {
        data[k] = String(v);
        if (name) tell('keep', { name: String(k), value: data[k] });
      },
      removeItem: function (k) {
        delete data[k];
        if (name) tell('keep', { name: String(k) });
      },
      clear: function () { Object.keys(data).forEach(own.removeItem); },
      key: function (i) { return Object.keys(data)[i] || null; }
    };
    return new Proxy(own, {
      get: function (t, k) { return k === 'length' ? Object.keys(data).length : k in t ? t[k] : data[k]; },
      set: function (t, k, v) { t.setItem(k, v); return true; },
      deleteProperty: function (t, k) { t.removeItem(k); return true; },
      ownKeys: function () { return Object.keys(data); }
    });
  }
  Object.defineProperty(window, 'localStorage', { value: box('local', start.kept) });
  Object.defineProperty(window, 'sessionStorage', { value: box('', {}) });

  // Fingers

  window.addEventListener('click', function (e) {
    var link = e.target instanceof Element && e.target.closest('a[href], area[href]');
    if (!link || e.defaultPrevented) return;
    var to = link.getAttribute('href') || '';
    if (typeof to !== 'string' || /^\s*javascript:/i.test(to)) return;
    e.preventDefault();
    if (to.charAt(0) === '#') jump(to);
    else if (!/^\s*(mailto|tel|sms):/i.test(to)) go(to);
  });
  function post(form, by) {
    function has(name) {
      var other = by && by.getAttribute('form' + name);
      return other != null ? other : HTMLFormElement.prototype.getAttribute.call(form, name);
    }
    var to = has('action') || at.href, data = new FormData(form), pairs = new URLSearchParams();
    if (by && by.name) data.append(by.name, by.value);
    data.forEach(function (v, k) { pairs.append(k, typeof v === 'string' ? v : v.name); });
    if (!/^post$/i.test(has('method') || '')) return go(to.replace(/[?#].*$/, '') + '?' + pairs);
    var parts = /^multipart\/form-data$/i.test(has('enctype') || '');
    packed('POST', undefined, parts ? data : pairs).then(function (q) {
      q.address = to;
      tell('go', q);
    });
  }
  window.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    e.preventDefault();
    post(e.target, e.submitter);
  });
  HTMLFormElement.prototype.submit = function () { post(this, null); };

  window.stop = function () { Object.keys(moving).forEach(function (id) { stop(Number(id)); }); };
  // The rules of the frame stop a picture that is not in the text. Then it is asked for here.
  window.addEventListener('error', function (e) {
    var picture = e.target;
    if (picture instanceof HTMLImageElement) {
      var src = picture.getAttribute('src');
      if (!src || /^(data|blob):/i.test(src)) return;
      e.stopImmediatePropagation();
      var now = src, id = ++count;
      // A camera sends one picture after the other. It ends when the page wants something else there, or nothing.
      waits[id] = moving[id] = function (d) {
        if (d.what !== 'picture') {
          delete waits[id];
          delete moving[id];
        }
        if (d.what === 'over') return;
        if (picture.getAttribute('src') !== now || (now !== src && !picture.isConnected)) return stop(id);
        var type = d.what ? d.type : !d.trouble && d.status < 400 && (d.headers.filter(function (h) { return h[0].toLowerCase() === 'content-type'; })[0] || [])[1];
        now = 'data:' + (type || 'image/none') + ';base64,' + (type ? btoa(d.body) : '');
        picture.src = now;
      };
      tell('ask', { id: id, address: src, method: 'GET', headers: [], body: '', picture: true });
    } else if (e instanceof ErrorEvent) tell('fault', { words: String(e.message) });
  }, true);
  ['alert', 'confirm', 'prompt'].forEach(function (name) {
    window[name] = function (question) {
      tell('box', { name: name, words: question === undefined ? '' : String(question) });
      return name === 'alert' ? undefined : name === 'confirm' ? false : null;
    };
  });

  var soon = 0;
  window.addEventListener('scroll', function () {
    soon = soon || setTimeout(function () { soon = 0; tell('scroll', { y: Math.round(window.scrollY) }); }, 100);
  }, { passive: true });
  document.addEventListener('DOMContentLoaded', function () {
    if (start.scroll) window.scrollTo(0, start.scroll);
    tell('ready');
  });
}`;
