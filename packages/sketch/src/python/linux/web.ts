import { computer, func, text } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Dict, typeOf, type Value } from '../value.ts';

/** Pages that a Raspberry Pi serves: http.server of Python and the part of Flask that small projects use. */

const CODES: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 411: 'Length Required', 413: 'Request Entity Too Large', 415: 'Unsupported Media Type', 418: "I'm a Teapot", 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
computer('http', { '_phrase(n)': (_: Runner, n: Value) => CODES[Number(n)]! }, `
from enum import IntEnum
class HTTPStatus(IntEnum):
    @property
    def phrase(self):
        return _phrase(self.value)
${Object.entries(CODES).map(([n, words]) => `    ${words.toUpperCase().replace(/[^A-Z ]/g, '').replaceAll(' ', '_')} = ${n}`).join('\n')}
`);
computer('html', {
  'escape(s, quote=True)': (m: Runner, s: Value, quote: Value) => {
    const t = text(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return m.truth(quote) ? t.replaceAll('"', '&quot;').replaceAll("'", '&#x27;') : t;
  },
  'unescape(s)': (_: Runner, s: Value) => text(s).replace(/&(lt|gt|quot|amp|#x27|#39);/g, (_all, n: string) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[n] ?? "'"),
});

// ---- http.server

computer('socketserver', {}, `
import socket, sys, threading, traceback
class BaseServer:
    timeout = None
    def __init__(self, server_address, RequestHandlerClass):
        self.server_address = server_address
        self.RequestHandlerClass = RequestHandlerClass
        self._stop = False
        self._idle = threading.Event()
        self._idle.set()
    def serve_forever(self, poll_interval=0.5):
        self._idle.clear()
        try:
            while not self._stop:
                self.socket.settimeout(poll_interval)
                self._one()
                self.service_actions()
        finally:
            self._stop = False
            self._idle.set()
    def handle_request(self):
        self.socket.settimeout(self.timeout)
        if not self._one():
            self.handle_timeout()
    def _one(self):
        try:
            request, client_address = self.socket.accept()
        except TimeoutError:
            return False
        if self.verify_request(request, client_address):
            try:
                self.process_request(request, client_address)
            except Exception:
                self.handle_error(request, client_address)
                self.shutdown_request(request)
        else:
            self.shutdown_request(request)
        return True
    def handle_timeout(self): pass
    def service_actions(self): pass
    def verify_request(self, request, client_address):
        return True
    def process_request(self, request, client_address):
        self.finish_request(request, client_address)
        self.shutdown_request(request)
    def finish_request(self, request, client_address):
        self.RequestHandlerClass(request, client_address, self)
    def shutdown_request(self, request):
        request.close()
    def handle_error(self, request, client_address):
        print('-' * 40, file=sys.stderr)
        print('Exception occurred during processing of request from', client_address, file=sys.stderr)
        traceback.print_exc()
        print('-' * 40, file=sys.stderr)
    def shutdown(self):
        self._stop = True
        self._idle.wait()
    def server_close(self):
        self.socket.close()
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.server_close()
class TCPServer(BaseServer):
    allow_reuse_address = False
    def __init__(self, server_address, RequestHandlerClass, bind_and_activate=True):
        super().__init__(server_address, RequestHandlerClass)
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if bind_and_activate:
            self.server_bind()
            self.server_activate()
    def server_bind(self):
        self.socket.bind(self.server_address)
        self.server_address = self.socket.getsockname()
    def server_activate(self):
        self.socket.listen(5)
class ThreadingMixIn:
    daemon_threads = False
    def _work(self, request, client_address):
        try:
            self.finish_request(request, client_address)
        except Exception:
            self.handle_error(request, client_address)
        finally:
            self.shutdown_request(request)
    def process_request(self, request, client_address):
        threading.Thread(target=self._work, args=(request, client_address), daemon=self.daemon_threads).start()
class ThreadingTCPServer(ThreadingMixIn, TCPServer): pass
class BaseRequestHandler:
    def __init__(self, request, client_address, server):
        self.request, self.client_address, self.server = request, client_address, server
        self.setup()
        try:
            self.handle()
        finally:
            self.finish()
    def setup(self): pass
    def handle(self): pass
    def finish(self): pass
class StreamRequestHandler(BaseRequestHandler):
    def setup(self):
        self.connection = self.request
        self.rfile = self.connection.makefile('rb')
        self.wfile = self.connection.makefile('wb')
    def finish(self):
        self.wfile.close()
        self.rfile.close()
`);

const TYPES = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', txt: 'text/plain', py: 'text/x-python', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', ico: 'image/vnd.microsoft.icon' };
/** A page that did not find its function: the program may only know another method. */
const noMethod = func('_no_method(handler, command)', (m: Runner, handler: Value, command: Value) => {
  m.world.note('http method', `${typeOf(handler).name} sınıfında do_${text(command)} adında bir fonksiyon yok, bu yüzden tarayıcı bir hata sayfası görür. Sayfayı gönderen fonksiyonun adı do_GET olmalı.`, `The class ${typeOf(handler).name} has no function do_${text(command)}, so the browser sees an error page. The function that sends the page has to be called do_GET.`);
});
computer('http.server', { _TYPES: new Dict(Object.entries(TYPES)), _no_method: noMethod }, String.raw`
import html, os, socketserver, sys, time
from http import HTTPStatus
from urllib.parse import unquote
class _Headers:
    def __init__(self, pairs):
        self._pairs = pairs
    def get(self, name, failobj=None):
        return next((v for k, v in self._pairs if k.lower() == name.lower()), failobj)
    def __getitem__(self, name):
        return self.get(name)
    def __contains__(self, name):
        return self.get(name) is not None
    def __iter__(self):
        return iter([k for k, v in self._pairs])
    def keys(self):
        return [k for k, v in self._pairs]
    def values(self):
        return [v for k, v in self._pairs]
    def items(self):
        return list(self._pairs)
    def __str__(self):
        return ''.join(f'{k}: {v}\n' for k, v in self._pairs) + '\n'
class HTTPServer(socketserver.TCPServer):
    allow_reuse_address = True
    def server_bind(self):
        super().server_bind()
        self.server_name, self.server_port = self.server_address
class ThreadingHTTPServer(socketserver.ThreadingMixIn, HTTPServer):
    daemon_threads = True
class BaseHTTPRequestHandler(socketserver.StreamRequestHandler):
    server_version = 'BaseHTTP/0.6'
    sys_version = 'Python/3.13.5'
    protocol_version = 'HTTP/1.0'
    default_request_version = 'HTTP/0.9'
    responses = {s: (s.phrase, '') for s in HTTPStatus}
    def handle(self):
        self.close_connection = True
        self.handle_one_request()
        while not self.close_connection:
            self.handle_one_request()
    def handle_one_request(self):
        self.raw_requestline = self.rfile.readline(65537)
        if not self.raw_requestline:
            self.close_connection = True
            return
        if not self.parse_request():
            return
        name = 'do_' + self.command
        if not hasattr(self, name):
            _no_method(self, self.command)
            self.send_error(HTTPStatus.NOT_IMPLEMENTED, f'Unsupported method ({self.command!r})')
            return
        getattr(self, name)()
        self.wfile.flush()
    def parse_request(self):
        self.requestline = self.raw_requestline.decode('latin-1').rstrip('\r\n')
        self.request_version = self.default_request_version
        words = self.requestline.split()
        self.command = None
        if len(words) != 3 or not words[2].startswith('HTTP/'):
            self.send_error(HTTPStatus.BAD_REQUEST, f'Bad request syntax ({self.requestline!r})')
            return False
        self.command, self.path, self.request_version = words
        pairs = []
        while True:
            line = self.rfile.readline().decode('latin-1').strip()
            if not line:
                break
            name, _, value = line.partition(':')
            pairs.append((name, value.strip()))
        self.headers = _Headers(pairs)
        way = self.headers.get('Connection', '').lower()
        self.close_connection = way == 'close' or not (self.protocol_version >= 'HTTP/1.1' and (self.request_version == 'HTTP/1.1' or way == 'keep-alive'))
        return True
    def send_error(self, code, message=None, explain=None):
        words = message or HTTPStatus(code).phrase
        self.log_error('code %d, message %s', int(code), words)
        self.send_response(code, words)
        self.send_header('Connection', 'close')
        body = f'<!DOCTYPE HTML>\n<html lang="en">\n<head><meta charset="utf-8"><title>Error response</title></head>\n<body>\n<h1>Error response</h1>\n<p>Error code: {int(code)}</p>\n<p>Message: {html.escape(words, quote=False)}.</p>\n</body>\n</html>\n'.encode()
        self.send_header('Content-Type', 'text/html;charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)
    def send_response(self, code, message=None):
        self.log_request(code)
        self.send_response_only(code, message)
        self.send_header('Server', self.version_string())
        self.send_header('Date', self.date_time_string())
    def send_response_only(self, code, message=None):
        if message is None:
            message = HTTPStatus(code).phrase if code in self.responses else ''
        self._lines = [f'{self.protocol_version} {int(code)} {message}\r\n']
    def send_header(self, keyword, value):
        if not hasattr(self, '_lines'):
            self._lines = []
        self._lines.append(f'{keyword}: {value}\r\n')
        if keyword.lower() == 'connection':
            self.close_connection = str(value).lower() == 'close'
    def end_headers(self):
        self._lines.append('\r\n')
        self.flush_headers()
    def flush_headers(self):
        if hasattr(self, '_lines'):
            self.wfile.write(''.join(self._lines).encode('latin-1'))
            self._lines = []
    def log_request(self, code='-', size='-'):
        self.log_message('"%s" %s %s', self.requestline, str(int(code)) if isinstance(code, int) else code, str(size))
    def log_error(self, format, *args):
        self.log_message(format, *args)
    def log_message(self, format, *args):
        sys.stderr.write(f'{self.address_string()} - - [{self.log_date_time_string()}] {format % args}\n')
    def version_string(self):
        return self.server_version + ' ' + self.sys_version
    def date_time_string(self, timestamp=None):
        return time.strftime('%a, %d %b %Y %H:%M:%S GMT', time.gmtime(timestamp))
    def log_date_time_string(self):
        return time.strftime('%d/%b/%Y %H:%M:%S')
    def address_string(self):
        return self.client_address[0]
class SimpleHTTPRequestHandler(BaseHTTPRequestHandler):
    server_version = 'SimpleHTTP/0.6'
    index_pages = ('index.html', 'index.htm')
    def __init__(self, *args, directory=None, **kwargs):
        self.directory = directory or os.getcwd()
        super().__init__(*args, **kwargs)
    def do_GET(self):
        self._send(True)
    def do_HEAD(self):
        self._send(False)
    def _send(self, body):
        path = self.translate_path(self.path)
        kind = self.guess_type(path)
        if os.path.isdir(path):
            page = next((os.path.join(path, n) for n in self.index_pages if os.path.isfile(os.path.join(path, n))), None)
            if page is None:
                names = sorted(os.listdir(path), key=str.lower)
                rows = ''.join(f'<li><a href="{html.escape(n)}">{html.escape(n)}</a></li>\n' for n in names)
                data = f'<!DOCTYPE HTML>\n<html lang="en">\n<head><meta charset="utf-8"><title>Directory listing for {html.escape(self.path)}</title></head>\n<body>\n<h1>Directory listing for {html.escape(self.path)}</h1>\n<hr>\n<ul>\n{rows}</ul>\n<hr>\n</body>\n</html>\n'.encode()
                kind = 'text/html; charset=utf-8'
            else:
                path, kind = page, 'text/html'
                data = open(page, 'rb').read()
        else:
            try:
                data = open(path, 'rb').read()
            except OSError:
                self.send_error(HTTPStatus.NOT_FOUND, 'File not found')
                return
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if body:
            self.wfile.write(data)
    def translate_path(self, path):
        parts = [p for p in unquote(path.split('?')[0].split('#')[0]).split('/') if p not in ('', '.', '..')]
        return os.path.join(self.directory, *parts)
    def guess_type(self, path):
        return _TYPES.get(path.rpartition('.')[2].lower(), 'application/octet-stream')
def test(HandlerClass=BaseHTTPRequestHandler, ServerClass=ThreadingHTTPServer, protocol='HTTP/1.0', port=8000, bind=None):
    with ServerClass((bind or '', port), HandlerClass) as httpd:
        print(f'Serving HTTP on 0.0.0.0 port {port} (http://0.0.0.0:{port}/) ...')
        httpd.serve_forever()
`);

// ---- pages with places for values, as Jinja has them

computer('markupsafe', {}, `
import html
class Markup(str):
    def __html__(self):
        return self
def escape(s):
    return s if isinstance(s, Markup) else Markup(html.escape(str(s), quote=True).replace('&quot;', '&#34;').replace('&#x27;', '&#39;'))
`);
computer('jinja2', {
  '_refuse(word)': (m: Runner, word: Value) => m.world.note('jinja', `Coff'un sayfa şablonlarında {% ${text(word)} %} yok. Olanlar: {{ değer }}, {% if %}, {% elif %}, {% else %}, {% for %} ve {% set %}.`, `The page templates of Coff have no {% ${text(word)} %}. There are: {{ value }}, {% if %}, {% elif %}, {% else %}, {% for %} and {% set %}.`),
}, String.raw`
import json, re
from markupsafe import Markup, escape
class TemplateError(Exception): pass
class TemplateNotFound(TemplateError): pass
class TemplateSyntaxError(TemplateError): pass
class UndefinedError(TemplateError): pass
class Undefined:
    def __str__(self):
        return ''
    def __bool__(self):
        return False
    def __len__(self):
        return 0
    def __iter__(self):
        return iter(())
_none = Undefined()
def _look(thing, name):
    if isinstance(thing, dict) and name in thing:
        return thing[name]
    return getattr(thing, name, _none)
_FILTERS = {
    'upper': lambda v: str(v).upper(), 'lower': lambda v: str(v).lower(), 'title': lambda v: str(v).title(), 'capitalize': lambda v: str(v).capitalize(), 'trim': lambda v: str(v).strip(),
    'length': len, 'count': len, 'first': lambda v: next(iter(v), _none), 'last': lambda v: list(v)[-1], 'sum': sum, 'sort': sorted, 'reverse': lambda v: list(reversed(v)), 'list': list, 'join': lambda v, d='': d.join(str(x) for x in v),
    'int': int, 'float': float, 'abs': abs, 'string': str, 'round': lambda v, n=0: round(float(v), n), 'default': lambda v, d='': d if isinstance(v, Undefined) else v, 'd': lambda v, d='': d if isinstance(v, Undefined) else v,
    'safe': Markup, 'e': escape, 'escape': escape, 'tojson': lambda v: Markup(json.dumps(v)), 'replace': lambda v, a, b: str(v).replace(a, b), 'format': lambda v, *a: v % a,
}
_NAMES = {'range': range, 'true': True, 'false': False, 'none': None, 'dict': dict, '_look': _look}
def _python(words):
    out = []
    for i, part in enumerate(re.split(r'''("[^"]*"|'[^']*')''', words)):
        if i % 2 == 0:
            while re.search(r'([A-Za-z_][\w]*|\)|\])\.([A-Za-z_]\w*)(?!\w*\s*\()', part):
                new = re.sub(r'((?:[A-Za-z_]\w*)(?:\[[^\]]*\])*)\.([A-Za-z_]\w*)(?!\w*\s*\()', r'_look(\1,"\2")', part, count=1)
                if new == part:
                    break
                part = new
        out.append(part)
    return ''.join(out)
def _split(words, mark):
    parts, depth, quote, now = [], 0, '', ''
    for c in words:
        if quote:
            quote = '' if c == quote else quote
        elif c in '"\'':
            quote = c
        elif c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif c == mark and not depth:
            parts.append(now)
            now = ''
            continue
        now += c
    return parts + [now]
def _value(words, names):
    first, *filters = _split(words.strip(), '|')
    chosen = re.match(r'(.*?)\s+if\s+(.*?)(?:\s+else\s+(.*))?$', first.strip())
    if chosen and not filters:
        yes, test, no = chosen.groups()
        return _value(yes, names) if _value(test, names) else _value(no, names) if no else _none
    try:
        value = eval(_python(first.strip()), {**_NAMES, **names})
    except NameError:
        value = _none
    except SyntaxError:
        raise TemplateSyntaxError(f'cannot read {words.strip()!r}')
    for f in filters:
        name, _, rest = f.strip().partition('(')
        if name not in _FILTERS:
            raise TemplateSyntaxError(f'No filter named {name!r}.')
        args = eval('(' + _python(rest.rstrip(' )')) + ',)', {**_NAMES, **names}) if rest.rstrip(' )') else ()
        value = _FILTERS[name](value, *args)
    return value
class Template:
    def __init__(self, source, autoescape=False):
        self._escapes = autoescape
        source = source.removesuffix('\n')
        parts = re.split(r'(\{\{.*?\}\}|\{%.*?%\}|\{#.*?#\})', source, flags=re.S)
        self._parts = []
        for i, p in enumerate(parts):
            if i % 2 == 0:
                if i and parts[i - 1].endswith('-%}'):
                    p = p.lstrip()
                if i + 1 < len(parts) and parts[i + 1].startswith('{%-'):
                    p = p.rstrip()
                self._parts.append(('text', p))
            elif p.startswith('{{'):
                self._parts.append(('value', p[2:-2].strip('- ')))
            elif p.startswith('{%'):
                word, _, rest = p[2:-2].strip('- ').partition(' ')
                self._parts.append((word, rest.strip()))
        self._tree, end = self._block(0, ())
    def _block(self, i, ends):
        out = []
        while i < len(self._parts):
            word, rest = self._parts[i]
            if word in ends:
                return out, i
            if word in ('text', 'value', 'set'):
                out.append((word, rest))
            elif word == 'if':
                ways = []
                test = rest
                while True:
                    body, i = self._block(i + 1, ('elif', 'else', 'endif'))
                    ways.append((test, body))
                    word, rest = self._parts[i]
                    if word == 'endif':
                        break
                    test = rest if word == 'elif' else 'true'
                out.append(('if', ways))
            elif word == 'for':
                m = re.match(r'(.+?)\s+in\s+(.+)$', rest)
                if not m:
                    raise TemplateSyntaxError("expected token 'in'")
                body, i = self._block(i + 1, ('else', 'endfor'))
                other = []
                if self._parts[i][0] == 'else':
                    other, i = self._block(i + 1, ('endfor',))
                out.append(('for', ([n.strip() for n in m.group(1).split(',')], m.group(2), body, other)))
            else:
                _refuse(word)
                raise TemplateSyntaxError(f'Encountered unknown tag {word!r}.')
            i += 1
        if ends:
            raise TemplateSyntaxError(f'Unexpected end of template. Jinja was looking for the following tags: {" or ".join(repr(e) for e in ends)}.')
        return out, i
    def _run(self, tree, names, out):
        for word, rest in tree:
            if word == 'text':
                out.append(rest)
            elif word == 'value':
                v = _value(rest, names)
                out.append(str(escape(v)) if self._escapes else str(v))
            elif word == 'set':
                name, _, words = rest.partition('=')
                names[name.strip()] = _value(words, names)
            elif word == 'if':
                for test, body in rest:
                    if _value(test, names):
                        self._run(body, names, out)
                        break
            else:
                targets, words, body, other = rest
                items = list(_value(words, names))
                for i, item in enumerate(items):
                    inner = dict(names)
                    inner.update(zip(targets, item) if len(targets) > 1 else [(targets[0], item)])
                    inner['loop'] = {'index': i + 1, 'index0': i, 'first': i == 0, 'last': i == len(items) - 1, 'length': len(items)}
                    self._run(body, inner, out)
                if not items:
                    self._run(other, names, out)
    def render(self, *args, **kwargs):
        out = []
        self._run(self._tree, dict(*args, **kwargs), out)
        return ''.join(out)
`);

// ---- Flask

computer('flask', {
  '_refuse(name)': (m: Runner, name: Value) => m.world.note('flask template', `Coff'ta programın diskinde ${text(name)} dosyası yok, çünkü proje yalnız main.py dosyasını taşır. Sayfayı metin olarak programa yaz: render_template_string(SAYFA, ad=deger)`, `In Coff the disk of the program has no file ${text(name)}, because the project holds only main.py. Write the page as a text into the program: render_template_string(PAGE, name=value)`),
}, String.raw`
import json as _json, re, sys, threading, time, traceback
from http import HTTPStatus
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import parse_qsl, unquote, quote, urlencode
from jinja2 import Template, TemplateNotFound
from markupsafe import Markup, escape
__version__ = '3.1.1'
_now = threading.local()
class _Values(dict):
    def __init__(self, pairs):
        super().__init__()
        self._all = {}
        for k, v in pairs:
            self._all.setdefault(k, []).append(v)
            self.setdefault(k, v)
    def __missing__(self, key):
        raise HTTPException(400)
    def get(self, key, default=None, type=None):
        if key not in self:
            return default
        try:
            return type(self[key]) if type else self[key]
        except ValueError:
            return default
    def getlist(self, key):
        return self._all.get(key, [])
class HTTPException(Exception):
    def __init__(self, code, description=None):
        self.code = int(code)
        self.name = HTTPStatus(self.code).phrase
        self.description = description
        super().__init__(f'{self.code} {self.name}')
class _Request:
    def __init__(self, handler, body):
        path, _, query = handler.path.partition('?')
        self.method, self.path, self.headers = handler.command, unquote(path), handler.headers
        self.query_string, self.full_path = query.encode(), handler.path
        self.remote_addr = handler.client_address[0]
        self.host = handler.headers.get('Host', '')
        self.host_url = f'http://{self.host}/'
        self.base_url = self.host_url + path.lstrip('/')
        self.url = self.base_url + ('?' + query if query else '')
        self.args = _Values(parse_qsl(query, True))
        self.data = body
        kind = handler.headers.get('Content-Type', '')
        self.content_type, self.mimetype = kind, kind.split(';')[0].strip().lower()
        self.is_json = self.mimetype == 'application/json'
        self.form = _Values(parse_qsl(body.decode('utf-8', 'replace'), True) if self.mimetype == 'application/x-www-form-urlencoded' else [])
        self.values = _Values([*self.args.items(), *self.form.items()])
        self.view_args, self.endpoint = {}, None
    def get_data(self, as_text=False):
        return self.data.decode() if as_text else self.data
    def get_json(self, force=False, silent=False):
        if not self.is_json and not force:
            if silent:
                return None
            raise HTTPException(415)
        try:
            return _json.loads(self.data)
        except ValueError:
            if silent:
                return None
            raise HTTPException(400)
    json = property(get_json)
class _Here:
    def __init__(self, name):
        self.__dict__['_name'] = name
    def _get(self):
        try:
            return getattr(_now, self._name)
        except AttributeError:
            raise RuntimeError('Working outside of request context.') from None
    def __getattr__(self, name):
        return getattr(self._get(), name)
    def __setattr__(self, name, value):
        setattr(self._get(), name, value)
class _Bag:
    def get(self, name, default=None):
        return getattr(self, name, default)
request, g = _Here('request'), _Here('g')
class Response:
    def __init__(self, response=b'', status=200, headers=None, mimetype=None, content_type=None):
        self.data = response.encode() if isinstance(response, str) else bytes(response) if isinstance(response, (bytes, bytearray)) else b''.join(p.encode() if isinstance(p, str) else p for p in response)
        self.status_code = int(str(status).split()[0])
        self.headers = {'Content-Type': content_type or ((mimetype or 'text/html') + ('; charset=utf-8' if (mimetype or 'text/').startswith('text/') else ''))}
        self.headers.update(headers or {})
    def get_data(self, as_text=False):
        return self.data.decode() if as_text else self.data
    def set_cookie(self, key, value='', max_age=None, **options):
        self.headers['Set-Cookie'] = f'{key}={value}' + (f'; Max-Age={max_age}' if max_age is not None else '') + '; Path=/'
def jsonify(*args, **kwargs):
    return Response(_json.dumps(kwargs or (args[0] if len(args) == 1 else list(args)), separators=(',', ':')) + '\n', mimetype='application/json')
def make_response(*args):
    return _answer(args[0] if len(args) == 1 else args)
def redirect(location, code=302):
    return Response(f'<!doctype html>\n<html lang=en>\n<title>Redirecting...</title>\n<h1>Redirecting...</h1>\n<p><a href="{escape(location)}">{escape(location)}</a></p>\n', code, {'Location': location})
def abort(code, description=None):
    raise HTTPException(code, description)
def render_template_string(source, **context):
    return Template(source, autoescape=True).render({'request': getattr(_now, 'request', None), 'url_for': url_for, 'g': getattr(_now, 'g', None), **context})
def render_template(name, **context):
    try:
        with open('templates/' + name) as f:
            source = f.read()
    except OSError:
        _refuse('templates/' + name)
        raise TemplateNotFound(name) from None
    return render_template_string(source, **context)
def url_for(endpoint, *, _external=False, **values):
    for rule in _now.app._rules:
        if rule.endpoint == endpoint:
            url = re.sub(r'<(?:\w+:)?(\w+)>', lambda m: quote(str(values.pop(m.group(1)))), rule.rule)
            return (_now.request.host_url.rstrip('/') if _external else '') + url + ('?' + urlencode(values) if values else '')
    raise RuntimeError(f"Could not build url for endpoint {endpoint!r}.")
def _answer(value):
    status, headers = None, None
    if isinstance(value, tuple):
        if len(value) == 3:
            value, status, headers = value
        elif isinstance(value[1], (dict, list)):
            value, headers = value
        else:
            value, status = value
    if value is None:
        raise TypeError(f"The view function for {_now.request.endpoint!r} did not return a valid response. The function either returned None or ended without a return statement.")
    r = value if isinstance(value, Response) else jsonify(value) if isinstance(value, (dict, list)) else Response(value) if isinstance(value, (str, bytes, bytearray)) or hasattr(value, '__next__') else None
    if r is None:
        raise TypeError(f"The view function did not return a valid response. The return type must be a string, dict, list, tuple with headers or status, Response instance, or WSGI callable, but it was a {type(value).__name__}.")
    if status is not None:
        r.status_code = int(str(status).split()[0])
    r.headers.update(headers or {})
    return r
_KINDS = {'string': (r'[^/]+', str), 'int': (r'\d+', int), 'float': (r'\d+\.\d+', float), 'path': (r'.+?', str)}
class _Rule:
    def __init__(self, rule, endpoint, view, methods):
        if not rule.startswith('/'):
            raise ValueError("urls must start with a leading slash")
        self.rule, self.endpoint, self.view = rule, endpoint, view
        self.methods = {m.upper() for m in methods}
        if 'GET' in self.methods:
            self.methods.add('HEAD')
        self.kinds = {}
        pattern = ''
        for i, part in enumerate(re.split(r'(<[^>]+>)', rule)):
            if i % 2:
                kind, colon, name = part[1:-1].rpartition(':')
                if (kind or 'string') not in _KINDS:
                    raise LookupError(f'the converter {kind!r} does not exist')
                self.kinds[name] = _KINDS[kind or 'string'][1]
                pattern += f'(?P<{name}>{_KINDS[kind or "string"][0]})'
            else:
                pattern += re.escape(part)
        self.pattern = re.compile(pattern + '$')
    def match(self, path):
        m = self.pattern.match(path)
        return m and {k: self.kinds[k](v) for k, v in m.groupdict().items()}
class Flask:
    def __init__(self, import_name, **options):
        self.name = 'main' if import_name == '__main__' else import_name
        self.config = {'DEBUG': False}
        self.debug = False
        self.view_functions = {}
        self._rules, self._errors, self._before, self._after = [], {}, [], []
    def add_url_rule(self, rule, endpoint=None, view_func=None, methods=None, **options):
        endpoint = endpoint or view_func.__name__
        if self.view_functions.get(endpoint, view_func) is not view_func:
            raise AssertionError(f'View function mapping is overwriting an existing endpoint function: {endpoint}')
        self.view_functions[endpoint] = view_func
        self._rules.append(_Rule(rule, endpoint, view_func, methods or ['GET']))
    def route(self, rule, methods=None, endpoint=None, **options):
        def add(f):
            self.add_url_rule(rule, endpoint, f, methods)
            return f
        return add
    def get(self, rule, **options):
        return self.route(rule, ['GET'], **options)
    def post(self, rule, **options):
        return self.route(rule, ['POST'], **options)
    def put(self, rule, **options):
        return self.route(rule, ['PUT'], **options)
    def delete(self, rule, **options):
        return self.route(rule, ['DELETE'], **options)
    def errorhandler(self, code):
        def add(f):
            self._errors[code] = f
            return f
        return add
    def before_request(self, f):
        self._before.append(f)
        return f
    def after_request(self, f):
        self._after.append(f)
        return f
    def _find(self, request):
        others = set()
        for rule in self._rules:
            values = rule.match(request.path)
            if values is None:
                if rule.rule.endswith('/') and rule.match(request.path + '/') is not None:
                    return lambda: redirect(request.path + '/' + ('?' + request.query_string.decode() if request.query_string else ''), 308)
                continue
            if request.method in rule.methods:
                request.view_args, request.endpoint = values, rule.endpoint
                return lambda: rule.view(**values)
            others |= rule.methods
        raise HTTPException(405 if others else 404)
    def _reply(self, handler, body):
        _now.app, _now.request, _now.g = self, _Request(handler, body), _Bag()
        try:
            try:
                view = self._find(_now.request)
                value = next((v for v in (f() for f in self._before) if v is not None), None)
                r = _answer(view() if value is None else value)
            except HTTPException as e:
                own = self._errors.get(e.code)
                r = _answer(own(e)) if own else Response(f'<!doctype html>\n<html lang=en>\n<title>{e.code} {e.name}</title>\n<h1>{e.name}</h1>\n<p>{escape(e.description or "")}</p>\n', e.code)
                if own and r.status_code == 200:
                    r.status_code = 200
        except Exception as e:
            stamp = time.strftime('%Y-%m-%d %H:%M:%S')
            print(f'[{stamp},000] ERROR in app: Exception on {_now.request.path} [{_now.request.method}]\n{traceback.format_exc()}', end='', file=sys.stderr)
            own = self._errors.get(500)
            r = _answer(own(e)) if own else Response('<!doctype html>\n<html lang=en>\n<title>500 Internal Server Error</title>\n<h1>Internal Server Error</h1>\n<p>The program made a mistake while it built this page. The terminal shows where.</p>\n', 500)
        for f in reversed(self._after):
            r = f(r)
        return r
    def run(self, host=None, port=None, debug=None, load_dotenv=True, **options):
        if debug is not None:
            self.debug = bool(debug)
        host, port = host or '127.0.0.1', int(port or 5000)
        app = self
        class Handler(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            def version_string(self):
                return 'Werkzeug/3.1.3 Python/3.13.5'
            def log_request(self, code='-', size='-'):
                self.log_message('"%s" %s %s', self.requestline, int(code), size)
            def __getattr__(self, name):
                if name.startswith('do_'):
                    return self._work
                raise AttributeError(name)
            def _work(self):
                body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
                r = app._reply(self, body)
                self.send_response(r.status_code)
                for k, v in r.headers.items():
                    self.send_header(k, v)
                self.send_header('Content-Length', str(len(r.data)))
                self.send_header('Connection', 'close')
                self.end_headers()
                if self.command != 'HEAD':
                    self.wfile.write(r.data)
        server = ThreadingHTTPServer((host, port), Handler)
        print(f" * Serving Flask app '{self.name}'\n * Debug mode: {'on' if self.debug else 'off'}")
        print('WARNING: This is a development server. Do not use it in a production deployment. Use a production WSGI server instead.', file=sys.stderr)
        if host == '0.0.0.0':
            import socket
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(('10.0.0.1', 9))
            print(f' * Running on all addresses (0.0.0.0)\n * Running on http://127.0.0.1:{port}\n * Running on http://{s.getsockname()[0]}:{port}', file=sys.stderr)
        else:
            print(f' * Running on http://{host}:{port}', file=sys.stderr)
        print('Press CTRL+C to quit', file=sys.stderr)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
`);
