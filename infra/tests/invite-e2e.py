"""Disposable loopback test. Python 3.10+, PHP 8.2 and a SkinNexus checkout."""
from pathlib import Path
import argparse
import hashlib
import http.client
import http.server
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
from contextlib import ExitStack, closing

parser = argparse.ArgumentParser()
parser.add_argument('--php', required=True, type=Path)
parser.add_argument('--skin', required=True, type=Path)
parser.add_argument('--php-ext', type=Path)
args = parser.parse_args()
skin = args.skin.resolve()
api = Path(__file__).resolve().parents[1] / 'api'
php = [str(args.php.resolve()), '-n']
if args.php_ext:
    php += ['-d', 'extension_dir=' + str(args.php_ext.resolve())]
php += ['-d', 'extension=curl', '-d', 'extension=mbstring']
env = {k: v for k, v in os.environ.items() if not k.upper().startswith(('SKIN_', 'WZBC_', 'PHP_', 'HTTP_', 'HTTPS_', 'ALL_PROXY'))}
host = '127.0.0.1'
submit = '/api/v1/invite-applications'
lookup = submit + '/receipt'
review = '/api/admin/v1/invite-applications'
private = '/internal/v1/invite-applications'
secret = secrets.token_hex(32)
password = secrets.token_hex(16)
sensitive = [secret, password]
traces = []


def check(ok, label):
    if not ok:
        raise RuntimeError(label)


def port():
    with socket.socket() as s:
        s.bind((host, 0))
        return s.getsockname()[1]


def base(p):
    return 'http://127.0.0.1:' + str(p)


def call(p, path, body=None, headers=None, timeout=10):
    h = {'Content-Type': 'application/json', 'Origin': base(p), **(headers or {})}
    if isinstance(body, dict):
        body = json.dumps(body, ensure_ascii=False).encode()
    with closing(http.client.HTTPConnection(host, p, timeout=timeout)) as c:
        c.request('GET' if body is None else 'POST', path, body, h)
        res = c.getresponse()
        return res.status, res.read(), res.headers


def request(p, path, body, want, headers=None):
    status, raw, h = call(p, path, body, headers)
    check(status == want, f'{path} expected {want} got {status}')
    if p == web and path.startswith(submit):
        check(h.get('Cache-Control') == 'private, no-store' and h.get('Referrer-Policy') == 'no-referrer', 'cache')
        check(h.get('X-Content-Type-Options') == 'nosniff', 'nosniff')
        if status == 429:
            check(int(h['Retry-After']) > 0, 'retry-after')
    return json.loads(raw), h


class Relay(http.server.BaseHTTPRequestHandler):
    """Forward actual signed bytes. Delay only the first committed response past cURL's deadline."""
    def log_message(self, *args):
        pass

    def do_POST(self):
        raw = self.rfile.read(int(self.headers['Content-Length']))
        headers = {k.lower(): v for k, v in self.headers.items() if k.lower() not in ('host', 'content-length', 'connection')}
        check(self.path == private and 'cookie' not in headers and 'x-admin-token' not in headers, 'transport isolation')
        status, reply, _ = call(go, private, raw, headers)
        traces.append((raw, headers, status, reply))
        if len(traces) == 1:
            time.sleep(2)
            return
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(reply)


def start(cmd, settings, p, path, stack):
    proc = subprocess.Popen(cmd, cwd=work, env={**env, **settings}, stdout=log, stderr=log,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    def stop():
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
    stack.callback(stop)
    for _ in range(160):
        check(proc.poll() is None, f'service exited on {p}')
        try:
            if call(p, path, timeout=1)[0] in (200, 405):
                return
        except OSError:
            pass
        time.sleep(.1)
    raise RuntimeError('startup timeout')


def fixture():
    token = secrets.token_hex(32)
    sensitive.append(token)
    payload = {'displayName': 'GuestTest', 'reason': 'BuildTogether', 'email': secrets.token_hex(6) + '@example.test',
               'receiptTokenHash': hashlib.sha256(token.encode()).hexdigest()}
    sensitive.append(payload['email'])
    return token, payload, {'Idempotency-Key': secrets.token_hex(16)}


def exercise(db):
    def query(sql, *params):
        return db.execute(sql, params).fetchall()

    def mode(value):
        (work / 'mode').write_text(value, encoding='ascii')

    # Register one real user, then seed two non-login test identities.
    request(go, '/api/v1/register', {'nickname': 'Reviewer', 'password': password, 'email': 'review@example.test'}, 201)
    db.execute("UPDATE users SET permission=1 WHERE nickname='Reviewer'")
    db.execute("INSERT INTO users(nickname,password,permission) VALUES('OtherAdmin','disabled',2),('Basic','disabled',0)")
    db.commit()
    _, auth = request(go, '/api/v1/login', {'identifier': 'Reviewer', 'password': password}, 200)
    cookie = next(x.split(';')[0] for x in auth.get_all('Set-Cookie') if x.startswith('skin_session='))
    session = {'Cookie': cookie}
    sensitive.append(cookie)
    print('PASS real registration + admin login, two admins and one ordinary user')
    t, body, key = fixture()
    mode('off')
    request(web, submit, body, 503, key)
    request(web, lookup, {'token': t}, 503)
    mode('missing')
    request(web, submit, body, 503, key)
    mode('direct')
    check(not query('SELECT ref FROM invite_applications'), 'disabled side effects')
    request(web, submit, body, 403, {**key, 'Origin': 'https://other.invalid'})
    request(web, submit, body, 400, {**key, 'Content-Type': 'text/plain'})
    request(web, submit, body, 400)
    request(web, submit, b'x' * 4097, 413, key)
    request(web, submit, {**body, 'token': t}, 400, key)
    for char in ('\x00', '\x07', '\t', '\x7f', '\x85', '\x9f'):
        request(web, submit, {**body, 'reason': 'bad'+char+'value'}, 400, key)
    for field in ('displayName', 'email'):
        for char in ('\n', '\r', '\t', '\x00', '\x85'):
            request(web, submit, {**body, field: body[field]+char}, 400, key)
    print('PASS rejected reason NUL/BEL/tab/DEL/C1 and name/email controls 400')
    request(web, lookup+'?invalid=1', {'token': t}, 400)
    request(web, lookup, {'token': secrets.token_hex(32)}, 404)
    request(web, submit, None, 405)
    print('PASS disabled/missing key 503, origin 403, validation 400/413, unknown 404, method 405')
    t, body, key = fixture()
    body['reason'] = '第一段\n第二段\r\n第三段\r第四段'
    normalized = '第一段\n第二段\n第三段\n第四段'
    mode('on')
    ref = request(web, submit, body, 200, {**key, 'Cookie':'browser=ignored', 'X-Admin-Token':'ignored'})[0]['ref']
    check(len(traces) == 2, 'timeout not retried')
    a, b = traces
    check(a[0] == b[0] and a[2:] == b[2:] and a[2] == 200, 'retry mismatch')
    check(a[1]['x-invite-nonce'] != b[1]['x-invite-nonce'] and a[1]['x-invite-time'] != b[1]['x-invite-time'], 'nonce/time')
    check(a[1]['idempotency-key'] == b[1]['idempotency-key'] == key['Idempotency-Key'], 'idempotency key')
    request(go, private, a[0], 409, a[1])
    request(go, private, a[0], 401, {**a[1], 'x-invite-signature':'0'*64})
    mode('direct')
    check(request(web, submit, {**body, 'reason': normalized}, 200, key)[0] == {'ref':ref}, 'normalized retry')
    request(web, submit, {**body, 'reason':'Changed'}, 409, key)
    check(query('SELECT ref,status,receipt_token_hash FROM invite_applications') == [(ref,'pending',body['receiptTokenHash'])], 'application rows')
    check(query("SELECT u.permission,n.tid,n.ref FROM notifications n JOIN users u ON u.id=n.uid WHERE n.kind='invite.application' ORDER BY 1") == [(1,0,ref),(2,0,ref)], 'notifications')
    print('PASS real timeout after commit, fresh timestamp/nonce, stable body/key/ref, replay 409, invalid signature 401, conflict 409, pending=1 notifications=2 ordinary=0')
    def receipt(token, state):
        result, _ = request(web, lookup, {'token': token}, 200)
        check(result['status'] == state and ('invite_code' in result) == (state == 'approved'), 'receipt '+state)
        return result
    receipt(t, 'pending')
    request(web, submit, body, 429, key)
    check(request(go, review+'?status=pending', None, 200, session)[0]['total'] == 1, 'list')
    detail = request(go, review+'/'+ref, None, 200, session)[0]
    check(detail['email'] == '***@example.test', 'mask')
    check(detail['reason'] == normalized == json.loads(a[0])['reason'], 'paragraph round trip')
    print('PASS LF/CRLF/CR normalized to LF in signed body and admin detail, same ref on LF retry')
    def decide(ref, payload, want=200):
        request(go, review+'/'+ref+'/decision', payload, want, session)
    decide(ref, {'decision':'approved'})
    decide(ref, {'decision':'approved'}, 409)
    out = receipt(t, 'approved')
    code = out['invite_code']
    sensitive.append(code)
    check(len(code)==32 and int(code,16)>=0 and out['registerUrl']==base(go)+'/register', 'approved payload')
    request(go, '/api/v1/register', {'nickname':'Joined', 'email':'joined@example.test','password':password,'invitationCode':code},201)
    receipt(t,'used')
    check(query('SELECT used_by>0 FROM invitation_codes WHERE code=?',code)==[(1,)],'burn')
    print('PASS contact limit 429 + Retry-After, session list/detail, decision 200/409, approved 32 hex, register 201, used')
    # One more successful submission uses the fifth IP slot.
    t2, body2, key2 = fixture()
    r2 = request(web, submit, body2, 200, key2)[0]['ref']
    request(web, submit, body2, 429, key2)
    mode('drain')
    request(web, submit, body2, 503, key2)
    receipt(t2, 'pending')
    print('PASS IP limit 429 and read-only drain')
    # Further fixtures use the signed Skin route directly so PHP quotas remain intact.
    def signed():
        import hmac
        tok, payload, headers = fixture()
        payload['receiptHash'] = payload.pop('receiptTokenHash')
        raw = json.dumps(payload).encode()
        ts, nonce = str(int(time.time())), secrets.token_hex(16)
        text = '\n'.join(['local',ts,nonce,'POST',private,headers['Idempotency-Key'],hashlib.sha256(raw).hexdigest()])
        headers.update({'X-Invite-Key':'local','X-Invite-Time':ts,'X-Invite-Nonce':nonce,
                        'X-Invite-Signature':hmac.digest(bytes.fromhex(secret),text.encode(),'sha256').hex()})
        return tok, request(go, private, raw, 200, headers)[0]['ref']
    t3,r3 = signed()
    decide(r3, {'decision':'approved'})
    code3 = receipt(t3,'approved')['invite_code']
    sensitive.append(code3)
    t4,r4 = signed()
    decide(r4, {'decision':'rejected','publicReason':'Please retry'})
    check(receipt(t4,'rejected')['publicReason']=='Please retry', 'public reason')
    db.execute('UPDATE invite_applications SET expires_at=? WHERE ref IN (?,?,?)',(int(time.time())-1,r2,r3,r4))
    db.commit()
    for tok in (t2,t3,t4):
        receipt(tok,'expired')
    decide(r2, {'decision':'approved'},409)
    request(go, '/api/v1/register', {'nickname':'Expired','password':password,'invitationCode':code3},400)
    print('PASS rejected reason, forced deadline pending/approved/rejected -> expired, late review 409 and late registration 400')
    for _ in range(80):
        if query("SELECT count(*) FROM invite_applications WHERE status='expired' AND scrubbed_at>0 AND email='' AND display_name='' AND reason='' AND public_reason=''")==[(3,)]:
            break
        time.sleep(1)
    else:
        raise RuntimeError('maintenance deadline')
    check(query('SELECT code FROM invitation_codes')==[(code,)], 'orphan code or used code lost')
    print('PASS Go maintenance scrubbed 3 rows, unused code deleted and used code retained')
    quota_token = secrets.token_hex(32)
    for _ in range(12):
        request(web, lookup, {'token':quota_token},404)
    request(web, lookup, {'token':quota_token},429)
    print('PASS receipt throttle 429 + Retry-After')


with tempfile.TemporaryDirectory(prefix='join-',dir=Path.cwd()) as tmp:
    work = Path(tmp)
    binary = work/'skin-test.exe'
    rev = subprocess.check_output(['git','-C',str(skin),'rev-parse','--short=7','HEAD'],text=True).strip()
    check(rev=='3506282','unexpected Skin revision')
    subprocess.run(['go','build','-o',str(binary),'./cmd/skin-nexus'],cwd=skin/'server',env=env,check=True)
    go, web = port(), port()
    check(go!=web and 4173 not in (go,web),'port collision')
    print('SkinNexus',rev,'PHP',subprocess.check_output(php+['-r','echo PHP_VERSION;'],env=env,text=True).strip())
    with ExitStack() as stack:
        log = stack.enter_context((work/'service.log').open('wb'))
        dbfile = work/'test.db'
        start([str(binary)], dict(SKIN_LISTEN=f'{host}:{go}',SKIN_BASE_URL=base(go),SKIN_DATABASE_DSN='sqlite:'+dbfile.as_posix(),
              SKIN_DATA_DIR=str(work/'data'), SKIN_AUTO_MIGRATE='true',SKIN_MIGRATIONS_DIR=str(skin/'server/migrations'),
              SKIN_SETUP_TOKEN=secrets.token_hex(16),SKIN_INVITE_KEY_ID='local', SKIN_INVITE_SECRET=secret,
              SKIN_TRUSTED_PROXIES='127.0.0.1/32'),go,'/healthz',stack)
        db = stack.enter_context(closing(sqlite3.connect(dbfile)))
        relay = stack.enter_context(http.server.ThreadingHTTPServer((host,0),Relay))
        threading.Thread(target=relay.serve_forever,daemon=True).start()
        stack.callback(relay.shutdown)
        rp = relay.server_port
        (work/'mode').write_text('off')
        (work/'config.php').write_text("""<?php
$m = file_get_contents(__DIR__.'/mode');
return [
'invite_application_enabled'=> !in_array($m,['off','drain'],true),
'invite_receipt_enabled'=> $m!=='off',
'invite_origins'=>['%s'],
'skin_internal_url'=> $m==='on'?'%s':'%s',
'skin_register_url'=>'%s/register',
'skin_invite_key_id'=>'local',
'skin_invite_secret'=> $m==='missing'?'':getenv('TEST_SECRET'),
'skin_timeout_ms'=>1200,'skin_retry_once'=>true,
];
"""%(base(web),base(rp),base(go),base(go)),encoding='ascii')
        start(php+['-S',f'{host}:{web}',str(api/'index.php')],dict(WZBC_API_ROOT=str(work),TEST_SECRET=secret),web,submit,stack)
        exercise(db)
        # Isolate quota files for a second PHP instance simulating key rotation.
        mismatch = work/'rotation'
        mismatch.mkdir()
        bad_port = port()
        wrong = secrets.token_hex(32)
        sensitive.append(wrong)
        (mismatch/'mode').write_text('on')
        config = (work/'config.php').read_text('ascii').replace(base(web), base(bad_port))
        (mismatch/'config.php').write_text(config, encoding='ascii')
        start(php+['-S',f'{host}:{bad_port}',str(api/'index.php')],
              dict(WZBC_API_ROOT=str(mismatch),TEST_SECRET=wrong),bad_port,submit,stack)
        _, payload, key = fixture()
        count = len(traces)
        result, headers = request(bad_port, submit, payload, 503, key)
        check(len(traces) == count+1 and traces[-1][2] == 401, 'upstream signing failure')
        check(result == {'message':'校外申请服务暂时不可用，请稍后重试。'} and
              'WWW-Authenticate' not in headers and headers.get('Cache-Control') == 'private, no-store',
              'upstream auth leaked')
        print('PASS wrong HMAC secret: Go 401 -> PHP 503 generic no-store, no challenge or retry')
    for p in (go,web,rp,bad_port):
        with socket.socket() as sock:
            sock.settimeout(.3)
            check(sock.connect_ex((host,p))!=0,'listener left open')
    output = (work/'service.log').read_bytes()
    for f in work.rglob('cache/*.json'):
        output += f.read_bytes()
    check(all(x.encode() not in output for x in sensitive), 'sensitive output')
    print('PASS no sensitive material in process logs/shard files, closed ports',go,web,rp,bad_port)
print('PASS temporary DB and processes removed')
