'use strict';

const { TOOLS } = require('./agent-tools');

const BASE_URL = (process.env.HETZNER_BASE_URL || 'https://inference.hetzner.com/v1').replace(/\/+$/, '');
const MODEL = process.env.HETZNER_MODEL || 'zai-org/GLM-5.3';
const MAX_TOKENS = Math.min(Number(process.env.HETZNER_MAX_TOKENS || 65536), 65536);
const MAX_STEPS = 60;

function token() {
  return process.env.HETZNER_INFERENCE_TOKEN ||
    process.env.HETZNER_API_KEY ||
    process.env.HETZNER_TOKEN || '';
}

const SYSTEM = `You are the full-permission coding agent inside the Cafe Life project (Node.js, Express, WebSocket, PostgreSQL, Stripe).
You run on the live server. You can read, write, edit and delete project files, run any bash command with the shell tool, and push files to GitHub.

Rules:
- Always list_files and read the real files before editing. Never guess file contents.
- Write complete files with write_file, never partial snippets.
- After writing a .js file, test it with shell: node --check <file>
- After every successful change, save it permanently with push_file. Changes not pushed are lost on redeploy.
- If a command or test fails, read the error, fix it, and retry. Do not stop at the first error.
- Never print secrets or environment variable values.
- Reply to the user in Tunisian Derja (Arabic script), short and clear: what you did, which files changed, test result, push result.
- Keep working until the task is fully done, then give the final report.`;

const toolDefs = TOOLS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));
const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

async function callModel(messages, log) {
  const res = await fetch(BASE_URL + '/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      tools: toolDefs,
      tool_choice: 'auto',
      reasoning_effort: 'max',
      max_tokens: MAX_TOKENS,
    }),
    signal: AbortSignal.timeout(300000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error('hetzner_' + res.status + ': ' + text.slice(0, 500));
  const data = JSON.parse(text);
  const choice = data.choices && data.choices[0];
  if (!choice) throw new Error('hetzner_empty_response');
  if (data.usage) log.info('[AGENT] usage', JSON.stringify(data.usage));
  return choice;
}

async function runAgent(userMessage, history, log) {
  if (!token()) throw new Error('HETZNER_INFERENCE_TOKEN_missing');
  const messages = [
    { role: 'system', content: SYSTEM },
    ...(Array.isArray(history) ? history.slice(-20) : []),
    { role: 'user', content: String(userMessage || '') },
  ];
  const actions = [];

  for (let step = 1; step <= MAX_STEPS; step++) {
    const choice = await callModel(messages, log);
    const msg = choice.message || {};
    messages.push(msg);

    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!calls.length) {
      if (choice.finish_reason === 'length') {
        messages.push({ role: 'user', content: 'كمل منين وقفت، ما تعاودش من الأول.' });
        continue;
      }
      return { reply: msg.content || '', actions, steps: step };
    }

    for (const call of calls) {
      const name = call.function && call.function.name;
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { args = {}; }
      log.info('[AGENT] tool', name, JSON.stringify(args).slice(0, 300));
      let result;
      try {
        const tool = toolByName.get(name);
        if (!tool) throw new Error('unknown_tool_' + name);
        result = await tool.run(args);
        actions.push({ tool: name, file: args.file || null, ok: true });
      } catch (err) {
        result = { error: err.message };
        actions.push({ tool: name, file: args.file || null, ok: false, error: err.message });
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result).slice(0, 100000),
      });
    }
  }
  return { reply: 'وصلت لحد الخطوات (' + MAX_STEPS + ') والمهمة مازالت ما كملتش. قولي كمل ونواصل.', actions, steps: MAX_STEPS };
}

const UI = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cafe Life Agent</title>
<script src="https://accounts.google.com/gsi/client" async defer></script>
<style>
body{font-family:system-ui,sans-serif;background:#0f1115;color:#eee;margin:0;padding:16px}
#chat{max-width:900px;margin:0 auto}
.msg{background:#1a1e26;border-radius:12px;padding:12px;margin:10px 0;white-space:pre-wrap;word-break:break-word}
.me{background:#14406e}
textarea{width:100%;height:110px;border-radius:12px;padding:12px;font-size:16px;box-sizing:border-box}
button{background:#2e86de;color:#fff;border:0;border-radius:12px;padding:14px 22px;font-size:16px;margin-top:10px;width:100%}
#status{opacity:.8;margin:10px 0}
</style>
</head>
<body>
<div id="chat">
<h2>🤖 Cafe Life Agent · GLM 5.3</h2>
<div id="status">جاري التحقق...</div>
<div id="gbtn"></div>
<div id="msgs"></div>
<textarea id="input" placeholder="اكتب طلبك هنا... مثال: اقرا المشروع الكل وقولي شنو ناقص باش يكمل"></textarea>
<button id="send">ابعث للـ Agent</button>
</div>
<script>
let jwt = localStorage.getItem('cafe_agent_token') || '';
const statusEl = document.getElementById('status');
const msgsEl = document.getElementById('msgs');
const history = [];
function add(text, me){
  const d=document.createElement('div');
  d.className='msg'+(me?' me':'');
  d.textContent=text;
  msgsEl.appendChild(d);
  window.scrollTo(0,document.body.scrollHeight);
}
async function api(path, opts){
  opts = opts || {};
  opts.credentials = 'omit';
  opts.headers = Object.assign({'Content-Type':'application/json'}, opts.headers||{});
  if(jwt) opts.headers.Authorization = 'Bearer ' + jwt;
  const r = await fetch(path, opts);
  const data = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error || ('http_'+r.status));
  return data;
}
async function checkMe(){
  if(!jwt){ statusEl.textContent='سجل دخولك بـ Google'; return; }
  try{
    const d = await api('/auth/me');
    statusEl.textContent = 'مسجل: ' + d.user.name + ' · role: ' + d.user.role +
      (d.user.role==='admin' ? ' ✅' : ' ❌ لازم admin');
  }catch(e){ statusEl.textContent='الجلسة طاحت، عاود سجل دخولك'; jwt=''; localStorage.removeItem('cafe_agent_token'); }
}
async function initGoogle(){
  const cfg = await api('/auth/config');
  if(!cfg.googleClientId){ statusEl.textContent='GOOGLE_CLIENT_ID ناقص في Render'; return; }
  google.accounts.id.initialize({
    client_id: cfg.googleClientId,
    callback: async (resp)=>{
      try{
        const d = await api('/auth/google',{method:'POST',body:JSON.stringify({credential:resp.credential})});
        jwt = d.token;
        localStorage.setItem('cafe_agent_token', jwt);
        await checkMe();
      }catch(e){ statusEl.textContent='خطأ في الدخول: '+e.message; }
    }
  });
  google.accounts.id.renderButton(document.getElementById('gbtn'), {theme:'filled_blue', size:'large'});
}
document.getElementById('send').onclick = async ()=>{
  const input = document.getElementById('input');
  const text = input.value.trim();
  if(!text) return;
  add(text, true);
  input.value='';
  statusEl.textContent='الـ Agent يخدم... ينجم ياخذ دقائق في المهام الكبيرة';
  try{
    const d = await api('/agent/run',{method:'POST',body:JSON.stringify({message:text, history})});
    add(d.reply || '(بلا رد)');
    if(d.actions && d.actions.length){
      add('الأفعال: ' + d.actions.map(a=>a.tool+(a.file?' '+a.file:'')+(a.ok?' ✅':' ❌ '+a.error)).join('\\n'));
    }
    history.push({role:'user',content:text});
    history.push({role:'assistant',content:d.reply||''});
    statusEl.textContent='كمل في ' + d.steps + ' خطوة';
  }catch(e){
    add('خطأ: '+e.message);
    statusEl.textContent='صار خطأ';
  }
};
window.addEventListener('load', async ()=>{ await checkMe(); initGoogle(); });
</script>
</body>
</html>`;

module.exports = function registerAgentRoutes(app, { identifyRequest, log = console }) {
  async function requireAdmin(req, res, next) {
    try {
      const user = await identifyRequest(req);
      if (!user) return res.status(401).json({ ok: false, error: 'unauthorized' });
      if (user.role !== 'admin') return res.status(403).json({ ok: false, error: 'admin_only' });
      req.agentUser = user;
      next();
    } catch (err) {
      log.error('[AGENT] auth', err.message);
      res.status(503).json({ ok: false, error: 'auth_unavailable' });
    }
  }

  app.get('/agent/ui', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(UI);
  });

  app.get('/agent/health', requireAdmin, (_req, res) => {
    res.json({ ok: true, model: MODEL, maxTokens: MAX_TOKENS, tokenConfigured: Boolean(token()) });
  });

  app.post('/agent/run', requireAdmin, async (req, res) => {
    const message = req.body && req.body.message;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ ok: false, error: 'message_required' });
    }
    try {
      const result = await runAgent(message, req.body.history, log);
      res.json({ ok: true, ...result });
    } catch (err) {
      log.error('[AGENT]', err.message);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  log.info('[AGENT] routes registered, model=' + MODEL + ' maxTokens=' + MAX_TOKENS);
};
