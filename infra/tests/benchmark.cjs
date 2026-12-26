'use strict';
// Optional local comparison. Run in a clone containing a831840. Not a CI pass/fail latency gate.
const fs = require('node:fs');
const {join, resolve} = require('node:path');
const {once} = require('node:events');
const {spawn, execFileSync} = require('node:child_process');
const {mkdtempSync, rmSync} = fs;
const {tmpdir} = require('node:os');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const php = process.env.TEST_PHP || 'php';
const flags = process.argv.slice(2);
const project = resolve(__dirname, '../..');
const baseline = 'a8318404202e5a81034ed3ac5a7c5e968f1e8b5f';
const percentiles = values => {
  values.sort((a,b) => a-b);
  return [0.5,0.95].map(p => +values[Math.ceil(p*values.length)-1].toFixed(3));
};
const worker = String.raw`
define("CACHE_DIR",getenv("WZBC_API_ROOT")."/cache");
require "lib/Cache.php";
require "lib/RateLimit.php";
$path = CACHE_DIR."/rl-global.json";
echo "ready\n";
fgets(STDIN);
$ms = [];
$writes = 0;
for ($i=0;$i<10;$i++) {
    if (getenv("MEASURE_WRITES")) touch($path, 1000000000);
    $start = hrtime(true);
    $result = WzbcApi\RateLimit::hit("global", 200, 3600);
    $ms[] = (hrtime(true) - $start) / 1e6;
    if ($result["ok"]) exit(2);
    clearstatcache(true,$path);
    if (getenv("MEASURE_WRITES") && filemtime($path)!==1000000000) ++$writes;
}
echo json_encode([$ms,$writes,memory_get_peak_usage(true)]);
`;

async function compare(ref) {
  const dir = mkdtempSync(join(tmpdir(), 'wzbc-bench-'));
  const env = {...process.env, WZBC_API_ROOT:dir, WZBC_DB_ENV:join(dir,'missing'), WZBC_SKIN_ENV:join(dir,'missing')};
  const options = {cwd:dir, env, windowsHide:true};
  const children = new Set();
  function launch(args, opts = options) {
    const proc = spawn(php, [...flags,...args], opts);
    children.add(proc);
    proc.closed = once(proc, 'close');
    proc.once('close', () => children.delete(proc));
    return proc;
  }
  try {
    fs.mkdirSync(join(dir,'lib'));
    const cache = join(dir,'cache');
    fs.mkdirSync(cache);
    for (const name of ['index.php','lib/Cache.php','lib/RateLimit.php','lib/SkinStats.php','lib/Identity.php',
      'lib/Env.php','lib/Db.php','lib/Weather.php','lib/Servers.php','lib/Json.php']) {
      const file = 'infra/api/' + name;
      const bytes = ref === 'worktree' ? fs.readFileSync(join(project,file))
        : execFileSync('git',['show',ref+':'+file],{cwd:project,windowsHide:true});
      fs.writeFileSync(join(dir,name), bytes);
    }
    const now = Math.floor(Date.now()/1000);
    const fixture = {users:3,players:2,skins:1,capes:0,skin_url:'https://example.invalid',recent_players:[],
      queried_at:new Date(now*1000).toISOString().replace('.000Z','+00:00')};
    const entry = join(cache,createHash('sha256').update('skin-stats:v1').digest('hex')+'.json');
    fs.writeFileSync(entry,JSON.stringify({expires:now+300,data:fixture}));
    const before = fs.statSync(entry).mtimeMs;
    const server = launch(['-S','127.0.0.1:0','index.php']);
    let output = '';
    const port = await new Promise((done,fail) => {
      const timer = setTimeout(()=>fail(Error('no local PHP server')),5000);
      server.stderr.on('data',chunk => {
        output = (output + chunk).slice(-1024);
        const match = /127\.0\.0\.1:(\d+)\) started/.exec(output);
        if (match) { clearTimeout(timer); done(match[1]); }
      });
    });
    const url = 'http://127.0.0.1:'+port+'/api/v1/skin-stats';
    const get = async () => {
      const t = performance.now();
      const response = await fetch(url,{signal:AbortSignal.timeout(10000)});
      const body = await response.json();
      const elapsed = performance.now()-t;
      assert.equal(response.status,200);
      assert.deepEqual(body.stats,fixture);
      return elapsed;
    };
    for(let i=0;i<10;i++) await get();
    for(const n of [1,12,32]) {
      const samples = [];
      for(let i=0;i<Math.ceil(96/n);i++) samples.push(...await Promise.all(Array.from({length:n},get)));
      console.log(ref.slice(0,8),'GET',n,'n',samples.length,'p50/p95 ms',percentiles(samples));
    }
    assert.equal(before,fs.statSync(entry).mtimeMs);
    server.kill();
    await server.closed;
    const global = join(cache,'rl-global.json');
    fs.writeFileSync(global,JSON.stringify({global:Array(200).fill(now)}));
    for (const n of [1,12,32]) {
      const workers = Array.from({length:n}, () => {
        const child = launch(['-r',worker],{...options,env:{...env,MEASURE_WRITES:n===1?'1':''}});
        let out = '';
        child.stdout.on('data',b=>{out+=b;});
        const ready = Promise.race([once(child.stdout,'data'),child.closed.then(()=>{if(!out) throw Error('worker exit');})]);
        return {child,ready,result:()=>JSON.parse(out.split('\n')[1])};
      });
      await Promise.all(workers.map(w=>w.ready));
      for (const w of workers) w.child.stdin.end('go\n');
      for (const w of workers) assert.equal((await w.child.closed)[0],0);
      const results = workers.map(w=>w.result());
      const times = results.flatMap(r=>r[0]);
      console.log(ref.slice(0,8),'deny',n,'n',times.length,'p50/p95 ms',percentiles(times),
        'peakBytes',Math.max(...results.map(r=>r[2])), 'replacements',n===1?results[0][1]:'-');
    }
  } finally {
    const pending = [...children];
    for(const child of pending) child.kill();
    await Promise.allSettled(pending.map(c=>c.closed));
    rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
}
(async()=>{await compare(baseline);await compare('worktree');})().catch(e=>{console.error(e);process.exitCode=1;});
