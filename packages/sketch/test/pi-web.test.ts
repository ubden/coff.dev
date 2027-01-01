import { describe, expect, it } from 'vitest';
import { fails, PI4, prints, Trial } from './pi.ts';

/** Opens a page with the phone and gives what it shows. */
function visit(t: Trial, address: string, method = 'GET', body = '', headers: [string, string][] = []) {
  const { net } = t.rig;
  if (!net.phone.wish) net.joins(net.phone, 'Coff-WiFi', 'coffcoff', t.rig.bench.time, 0);
  const x = net.ask(net.phone, { address, method, body, headers }, t.rig.bench.time);
  for (let i = 0; i < 60 && !x.look(t.rig.bench.time).done; i++) t.run(0.05);
  return { status: x.reader.status, body: x.reader.body, trouble: x.trouble, to: x.reader.header('Location') };
}
const LED = { d: 'generic/led-5mm', r: 'generic/resistor' };
const LED_WIRES = ['u:GPIO17 r:1', 'r:2 d:A', 'd:K u:GND1'];

describe('pages from a Raspberry Pi', () => {
  it('http.server sends a page and switches a light', () => {
    const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `from http.server import BaseHTTPRequestHandler, HTTPServer
from gpiozero import LED
led = LED(17)
class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/on':
            led.on()
        if self.path == '/off':
            led.off()
        self.send_response(200)
        self.send_header('Content-type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(f'<h1>{"açık" if led.is_lit else "kapalı"}</h1>'.encode())
server = HTTPServer(('', 8000), Page)
print('ready')
server.serve_forever()`).run(0.6);
    expect(t.lines).toEqual(['ready']);
    visit(t, 'http://192.168.1.100:8000/');
    expect(t.rig.net.pages(t.rig.net.phone, t.rig.bench.time).map((p) => p.address)).toEqual(['http://192.168.1.100:8000/', 'http://raspberrypi.local:8000/']);
    expect(visit(t, 'http://192.168.1.100:8000/on')).toMatchObject({ status: 200, body: expect.stringContaining('<h1>a') });
    expect(t.hand('GPIO17')).toBe('high');
    expect(t.lines[2]).toMatch(/^192\.168\.1\.50 - - \[\d\d\/\w{3}\/\d{4} \d\d:\d\d:\d\d\] "GET \/on HTTP\/1\.1" 200 -$/);
    expect(visit(t, 'http://raspberrypi.local:8000/', 'POST', 'a=1').status).toBe(501);
    expect(t.board.problem).toBeUndefined();
  });

  it('SimpleHTTPRequestHandler shows files', () => {
    const t = new Trial({ u: PI4 }, [], `from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
with open('index.html', 'w') as f:
    f.write('<p>file</p>')
ThreadingHTTPServer(('0.0.0.0', 8080), SimpleHTTPRequestHandler).serve_forever()`).run(0.5);
    expect(visit(t, 'http://192.168.1.100:8080/')).toMatchObject({ status: 200, body: '<p>file</p>' });
    expect(visit(t, 'http://192.168.1.100:8080/x.txt').status).toBe(404);
  });

  it('Flask has routes, forms, templates and JSON', () => {
    const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `from flask import Flask, request, jsonify, render_template_string, redirect, url_for
from gpiozero import LED
app = Flask(__name__)
led = LED(17)
PAGE = """<h1>{{ title }}</h1>
{% if on %}<b>on</b>{% else %}<b>off</b>{% endif %}
{% for n in names %}<i>{{ loop.index }}{{ n|upper }}</i>{% endfor %}{{ user.name }}"""
@app.route('/')
def index():
    return render_template_string(PAGE, title='<Pi>', on=led.is_lit, names=['a', 'b'], user={'name': 'Ada'})
@app.route('/led/<int:n>/<state>')
def switch(n, state):
    led.value = state == 'on'
    return redirect(url_for('index'))
@app.route('/api', methods=['GET', 'POST'])
def api():
    if request.method == 'POST':
        return {'got': request.json['x'] + 1}
    return jsonify(on=led.is_lit, q=request.args.get('q', 0, type=int))
@app.post('/form')
def form():
    return request.form['name'], 201
@app.route('/bad')
def bad():
    return 1 / 0
if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)`).run(1);
    expect(t.lines.slice(0, 2)).toEqual([" * Serving Flask app 'main'", ' * Debug mode: off']);
    expect(t.text).toContain(' * Running on http://192.168.1.100:5000');
    const at = 'http://192.168.1.100:5000';
    expect(visit(t, `${at}/`)).toMatchObject({ status: 200, body: '<h1>&lt;Pi&gt;</h1>\n<b>off</b>\n<i>1A</i><i>2B</i>Ada' });
    expect(visit(t, `${at}/led/1/on`)).toMatchObject({ status: 302, to: '/' });
    expect(t.hand('GPIO17')).toBe('high');
    expect(visit(t, `${at}/api?q=7`).body).toBe('{"on":true,"q":7}\n');
    expect(visit(t, `${at}/api`, 'POST', '{"x": 4}', [['Content-Type', 'application/json']]).body).toBe('{"got":5}\n');
    expect(visit(t, `${at}/form`, 'POST', 'name=Ay%C5%9Fe', [['Content-Type', 'application/x-www-form-urlencoded']]).status).toBe(201);
    expect(visit(t, `${at}/led/x/on`).status).toBe(404);
    expect(visit(t, `${at}/form`).status).toBe(405);
    expect(visit(t, `${at}/bad`).status).toBe(500);
    expect(t.text).toContain('ERROR in app: Exception on /bad [GET]');
    expect(t.text).toContain('ZeroDivisionError: division by zero');
  });

  it('says why nobody can open the page', () => {
    const t = new Trial({ u: PI4 }, [], "from flask import Flask\napp = Flask(__name__)\n@app.route('/')\ndef a():\n    return 'hi'\napp.run()").run(1);
    expect(t.notes).toEqual(['only inside']);
    expect(visit(t, 'http://192.168.1.100:5000/').trouble).toBe('refused');
    expect(fails("from http.server import HTTPServer, BaseHTTPRequestHandler\nHTTPServer(('', 80), BaseHTTPRequestHandler)")).toMatchObject({ says: 'PermissionError: [Errno 13] Permission denied', en: expect.stringContaining('8000') });
  });
});

describe('the network from a program', () => {
  it('asks another Raspberry Pi with requests, urllib and sockets', () => {
    const t = new Trial({ u: PI4, v: PI4 }, [], `import requests, time, socket, urllib.request
time.sleep(1)
r = requests.get('http://raspberrypi-2.local:8000/x', params={'a': 'b c'}, timeout=3)
print(r.status_code, r.json()['path'], r.ok, r)
with urllib.request.urlopen('http://192.168.1.101:8000/y') as f:
    print(f.status, f.read().decode())
s = socket.create_connection(('192.168.1.101', 8000))
s.sendall(b'GET /z HTTP/1.0\\r\\n\\r\\n')
print(s.recv(1024).split(b'\\r\\n')[0])
for url in ('http://192.168.1.101:81/', 'http://192.168.1.77/'):
    try:
        requests.get(url, timeout=5)
    except requests.exceptions.ConnectionError as e:
        print(str(e)[-28:-3])
try:
    socket.create_connection(('192.168.1.101', 9))
except ConnectionRefusedError as e:
    print(e)`, { v: `import json
from http.server import *
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'path': self.path}).encode())
    def log_message(self, *args):
        pass
HTTPServer(('', 8000), H).serve_forever()` }).run(9);
    expect(t.board.problem).toBeUndefined();
    expect(t.lines).toEqual(['200 /x?a=b+c True <Response [200]>', '200 {"path": "/y"}', "b'HTTP/1.0 200 OK'", '[Errno 111] Connection refused'.slice(-25), '[Errno 113] No route to host'.slice(-25), '[Errno 111] Connection refused']);
  });

  it('works with addresses', () => {
    expect(prints(`from urllib.parse import *
u = urlparse('http://pi.local:80/a/b?x=1&y=%C3%BC#top')
print(u.hostname, u.port, u.path, u.query, parse_qs(u.query))
print(quote('a b/ü'), unquote('a%20b'), urlencode({'q': 'a&b', 'n': 1}), urljoin('http://x/a/b', '../c'))`)).toEqual(["pi.local 80 /a/b x=1&y=%C3%BC {'x': ['1'], 'y': ['ü']}", 'a%20b/%C3%BC a b q=a%26b&n=1 http://x/c']);
  });
});
