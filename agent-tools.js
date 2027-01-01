'use strict';

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const ROOT = __dirname;
const MAX_READ = 200 * 1024;
const MAX_OUTPUT = 30000;

function safePath(rel) {
  const clean = String(rel || '').replace(/^\/+/, '');
  const full = path.resolve(ROOT, clean);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
    throw new Error('path_outside_project');
  }
  return full;
}

function relOf(full) {
  return path.relative(ROOT, full).split(path.sep).join('/');
}

function listFiles(dir = '.', depth = 0, out = []) {
  if (depth > 6 || out.length > 500) return out;
  const full = safePath(dir);
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const child = path.join(full, entry.name);
    if (entry.isDirectory()) listFiles(relOf(child), depth + 1, out);
    else out.push(relOf(child));
  }
  return out;
}

function readFile(file) {
  const full = safePath(file);
  const stat = fs.statSync(full);
  if (!stat.isFile()) throw new Error('not_a_file');
  if (stat.size > MAX_READ) throw new Error('file_too_large_' + stat.size);
  return fs.readFileSync(full, 'utf8');
}

function writeFile(file, content) {
  const full = safePath(file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, String(content == null ? '' : content), 'utf8');
  return { file: relOf(full), bytes: Buffer.byteLength(String(content || '')) };
}

function deleteFile(file) {
  const full = safePath(file);
  fs.rmSync(full, { recursive: false, force: false });
  return { deleted: relOf(full) };
}

function shell(command, timeoutMs = 120000) {
  return new Promise((resolve) => {
    exec(String(command || ''), {
      cwd: ROOT,
      timeout: Math.min(Math.max(Number(timeoutMs) || 120000, 1000), 300000),
      maxBuffer: 10 * 1024 * 1024,
      env: process.env,
      shell: '/bin/bash',
    }, (error, stdout, stderr) => {
      resolve({
        exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        timedOut: Boolean(error && error.killed),
        stdout: String(stdout || '').slice(-MAX_OUTPUT),
        stderr: String(stderr || '').slice(-MAX_OUTPUT),
      });
    });
  });
}

// Push one file to GitHub through the API.
// On Render the filesystem is temporary, GitHub is the real save.
async function pushFileToGithub(file, message) {
  const token = process.env.GITHUB_TOKEN || '';
  const repo = process.env.GITHUB_REPO || '';
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!token || !repo) throw new Error('GITHUB_TOKEN_or_GITHUB_REPO_missing');

  const rel = relOf(safePath(file));
  // A file that no longer exists locally is deleted on GitHub too
  const content = fs.existsSync(safePath(rel)) ? readFile(rel) : null;
  const api = 'https://api.github.com/repos/' + repo + '/contents/' +
    rel.split('/').map(encodeURIComponent).join('/');
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'cafe-life-agent',
  };

  // With a Render key the agent deploys once at the end, so pushes must not restart it midway
  const skip = process.env.RENDER_API_KEY ? ' [skip render]' : '';
  let sha;
  const getRes = await fetch(api + '?ref=' + encodeURIComponent(branch), { headers });
  if (getRes.ok) sha = (await getRes.json()).sha;
  else if (getRes.status !== 404) throw new Error('github_get_' + getRes.status);

  if (content === null) {
    if (!sha) throw new Error('file_not_found_locally_or_on_github');
    const delRes = await fetch(api, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ message: (message || ('agent: delete ' + rel)) + skip, sha, branch }),
    });
    if (!delRes.ok) throw new Error('github_delete_' + delRes.status + ': ' + (await delRes.text()).slice(0, 300));
    const deleted = await delRes.json();
    return { file: rel, branch, deleted: true, commit: deleted.commit && deleted.commit.sha };
  }

  const putRes = await fetch(api, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: (message || ('agent: update ' + rel)) + skip,
      content: Buffer.from(content, 'utf8').toString('base64'),
      branch,
      ...(sha ? { sha } : {}),
    }),
  });
  if (!putRes.ok) {
    const text = await putRes.text();
    throw new Error('github_put_' + putRes.status + ': ' + text.slice(0, 300));
  }
  const data = await putRes.json();
  return { file: rel, branch, commit: data.commit && data.commit.sha };
}

async function renderApi(method, apiPath, body) {
  const key = process.env.RENDER_API_KEY || '';
  if (!key) throw new Error('RENDER_API_KEY_missing');
  const res = await fetch('https://api.render.com/v1/' + String(apiPath).replace(/^\/+/, ''), {
    method,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  return { status: res.status, body: (await res.text()).slice(0, MAX_OUTPUT) };
}

const TOOLS = [
  {
    name: 'render_api',
    description: 'Call the Render REST API (services, deploys, env vars, logs). Path is relative to /v1. To change one variable use PUT /services/{id}/env-vars/{key}; a PUT on the whole env-vars list replaces ALL of them.',
    parameters: {
      type: 'object',
      properties: { method: { type: 'string' }, path: { type: 'string' }, body: { type: 'object' } },
      required: ['method', 'path'],
    },
    run: async ({ method, path: apiPath, body }) => renderApi(method, apiPath, body),
  },
  {
    name: 'list_files',
    description: 'List all project files',
    parameters: { type: 'object', properties: {} },
    run: async () => ({ files: listFiles() }),
  },
  {
    name: 'read_file',
    description: 'Read a project file. Path relative to project root, example server.js',
    parameters: {
      type: 'object',
      properties: { file: { type: 'string' } },
      required: ['file'],
    },
    run: async ({ file }) => ({ file, content: readFile(file) }),
  },
  {
    name: 'write_file',
    description: 'Create or fully overwrite a project file with complete content',
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['file', 'content'],
    },
    run: async ({ file, content }) => writeFile(file, content),
  },
  {
    name: 'delete_file',
    description: 'Delete a project file',
    parameters: {
      type: 'object',
      properties: { file: { type: 'string' } },
      required: ['file'],
    },
    run: async ({ file }) => deleteFile(file),
  },
  {
    name: 'shell',
    description: 'Run a bash command in the project root on the server. Full permissions.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeoutMs: { type: 'number' },
      },
      required: ['command'],
    },
    run: async ({ command, timeoutMs }) => shell(command, timeoutMs),
  },
  {
    name: 'push_file',
    description: 'Save a file permanently by committing it to GitHub. Required after write_file or delete_file (a deleted file is removed from GitHub), otherwise the change is lost on redeploy.',
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['file'],
    },
    run: async ({ file, message }) => pushFileToGithub(file, message),
  },
];

module.exports = { TOOLS, listFiles, readFile, writeFile, deleteFile, shell, pushFileToGithub };