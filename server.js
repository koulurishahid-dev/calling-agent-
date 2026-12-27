require('dotenv').config();
const express = require('express');
const twilio = require('twilio');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const app = express();
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const PORT = Number(process.env.PORT || 3004);
const business = process.env.BUSINESS_NAME || 'our business';
const fieldNames = (process.env.LEAD_FIELDS || 'name,request,callback_time')
  .split(',').map(s => s.trim()).filter(Boolean);
const labels = { name: 'your name', request: 'what you need help with', callback_time: 'a good time to call you back', email: 'your email address', service: 'which service you are interested in' };
const dataDir = path.join(__dirname, 'data');
const store = path.join(dataDir, 'leads.jsonl');
const telecallersStore = path.join(dataDir, 'telecallers.json');
fs.mkdirSync(dataDir, { recursive: true });

let routingIndex = 0;

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Optional HTTP Basic Auth for CRM dashboard and API (enabled when CRM_PASSWORD is set)
function verifyCrmAuth(req, res, next) {
  const expectedPass = process.env.CRM_PASSWORD || '';
  if (!expectedPass) return next();
  const expectedUser = process.env.CRM_USERNAME || 'admin';
  const header = req.get('Authorization') || '';
  if (!header.startsWith('Basic ')) {
    res.set('WWW-Authenticate', 'Basic realm="CallDesk CRM"');
    return res.status(401).send('Authentication required');
  }
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const user = sep >= 0 ? decoded.slice(0, sep) : '';
  const pass = sep >= 0 ? decoded.slice(sep + 1) : '';
  if (!safeEqual(user, expectedUser) || !safeEqual(pass, expectedPass)) {
    res.set('WWW-Authenticate', 'Basic realm="CallDesk CRM"');
    return res.status(401).send('Invalid credentials');
  }
  next();
}

function isPublicWebhookOrHealth(req) {
  return ['/api/status', '/voice', '/step', '/fallback', '/voicemail', '/exotel/call', '/exotel/route'].includes(req.path);
}

app.use((req, res, next) => {
  if (isPublicWebhookOrHealth(req)) return next();
  return verifyCrmAuth(req, res, next);
});
app.use(express.static(path.join(__dirname, 'public')));

function verifyTwilio(req, res, next) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return next(); // convenient for local setup; set token before production
  const signature = req.get('X-Twilio-Signature') || '';
  const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  if (!twilio.validateRequest(token, signature, url, req.body)) return res.sendStatus(403);
  next();
}
app.use(['/voice', '/step', '/fallback', '/voicemail'], verifyTwilio);

function gatherPrompt(res, prompt, action) {
  const g = res.gather({ input: 'speech', action, method: 'POST', speechTimeout: 'auto', timeout: 6, language: 'en-US' });
  g.say({ voice: 'Polly.Joanna' }, prompt);
  res.redirect({ method: 'POST' }, '/fallback');
}
function question(key) { return `Please tell me ${labels[key] || key.replaceAll('_', ' ')}.`; }

function cleanRecordingUrl(value) {
  const str = String(value ?? '').trim();
  if (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') return '';
  return str;
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return digits;
}

function sanitizeLead(lead) {
  const recordingUrl = cleanRecordingUrl(lead.recordingUrl);
  const answers = { ...(lead.answers || {}) };
  if (!recordingUrl && answers.request === 'Voice recording captured') {
    answers.request = answers.menu_choice === '3' ? 'Callback requested' : 'Inbound Exotel call';
  }
  return { ...lead, recordingUrl, answers };
}

function readLeads() {
  if (!fs.existsSync(store)) return [];
  return fs.readFileSync(store, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try {
        return sanitizeLead(JSON.parse(line));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}
function writeLeads(leads) {
  fs.writeFileSync(store, leads.map(lead => JSON.stringify(lead)).join('\n') + (leads.length ? '\n' : ''), 'utf8');
}

function readTelecallers() {
  if (!fs.existsSync(telecallersStore)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(telecallersStore, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeTelecallers(list) {
  fs.writeFileSync(telecallersStore, JSON.stringify(list, null, 2) + '\n', 'utf8');
}

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/api/status', (_req, res) => res.json({ status: 'ok', service: 'business call lead agent', leadFields: fieldNames }));
app.get('/api/leads', (_req, res) => res.json(readLeads()));
app.patch('/api/leads/:id', (req, res) => {
  const leads = readLeads();
  const lead = leads.find(item => item.id === req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const allowedStatuses = ['new', 'contacted', 'qualified', 'converted', 'closed'];
  if (req.body.status && allowedStatuses.includes(req.body.status)) lead.status = req.body.status;
  if (typeof req.body.notes === 'string') lead.notes = req.body.notes.slice(0, 5000);
  if (typeof req.body.assignedTo === 'string') lead.assignedTo = req.body.assignedTo.trim().slice(0, 120);
  lead.updatedAt = new Date().toISOString();
  writeLeads(leads);
  res.json(lead);
});

app.get('/api/telecallers', (_req, res) => res.json(readTelecallers()));
app.post('/api/telecallers', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 100);
  const phone = normalizePhone(req.body.phone);
  if (!name || !phone) return res.status(400).json({ error: 'Name and valid phone number are required' });
  const allowedLangs = ['english', 'telugu', 'hindi'];
  const rawLangs = Array.isArray(req.body.languages) ? req.body.languages : ['english', 'telugu', 'hindi'];
  const languages = rawLangs.map(l => String(l).toLowerCase().trim()).filter(l => allowedLangs.includes(l));
  const list = readTelecallers();
  const agent = {
    id: `tc_${Date.now()}`,
    name,
    phone,
    languages: languages.length ? languages : ['english'],
    active: req.body.active !== false,
    createdAt: new Date().toISOString()
  };
  list.push(agent);
  writeTelecallers(list);
  res.status(201).json(agent);
});
app.patch('/api/telecallers/:id', (req, res) => {
  const list = readTelecallers();
  const agent = list.find(item => item.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Telecaller not found' });
  if (typeof req.body.name === 'string' && req.body.name.trim()) agent.name = req.body.name.trim().slice(0, 100);
  if (typeof req.body.phone === 'string') {
    const normalized = normalizePhone(req.body.phone);
    if (!normalized) return res.status(400).json({ error: 'Valid phone number is required' });
    agent.phone = normalized;
  }
  if (Array.isArray(req.body.languages)) {
    const allowedLangs = ['english', 'telugu', 'hindi'];
    const languages = req.body.languages.map(l => String(l).toLowerCase().trim()).filter(l => allowedLangs.includes(l));
    if (languages.length) agent.languages = languages;
  }
  if (typeof req.body.active === 'boolean') agent.active = req.body.active;
  agent.updatedAt = new Date().toISOString();
  writeTelecallers(list);
  res.json(agent);
});
app.delete('/api/telecallers/:id', (req, res) => {
  const list = readTelecallers();
  const next = list.filter(item => item.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: 'Telecaller not found' });
  writeTelecallers(next);
  res.json({ deleted: true, id: req.params.id });
});
app.post('/voice', (req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  const caller = req.body.From || '';
  const first = fieldNames[0];
  gatherPrompt(vr, `${process.env.GREETING || `Thanks for calling ${business}.`} ${question(first)}`, `/step?i=0&from=${encodeURIComponent(caller)}`);
  res.type('text/xml').send(vr.toString());
});
app.post('/step', (req, res) => {
  const i = Number(req.query.i || 0);
  const from = req.query.from || req.body.From || '';
  const answer = String(req.body.SpeechResult || '').trim();
  const lead = req.query.lead ? JSON.parse(Buffer.from(req.query.lead, 'base64url').toString()) : { caller: from, createdAt: new Date().toISOString(), answers: {} };
  if (answer && fieldNames[i]) lead.answers[fieldNames[i]] = answer;
  const next = i + 1;
  const vr = new twilio.twiml.VoiceResponse();
  if (!answer) {
    gatherPrompt(vr, `Sorry, I didn't catch that. ${question(fieldNames[i] || fieldNames[0])}`, `/step?i=${i}&from=${encodeURIComponent(from)}&lead=${encodeURIComponent(Buffer.from(JSON.stringify(lead)).toString('base64url'))}`);
  } else if (next < fieldNames.length) {
    gatherPrompt(vr, question(fieldNames[next]), `/step?i=${next}&from=${encodeURIComponent(from)}&lead=${encodeURIComponent(Buffer.from(JSON.stringify(lead)).toString('base64url'))}`);
  } else {
    lead.id = `lead_${Date.now()}`;
    lead.status = 'new';
    lead.notes = '';
    fs.appendFileSync(store, `${JSON.stringify(lead)}\n`, 'utf8');
    vr.say({ voice: 'Polly.Joanna' }, process.env.CALLBACK_MESSAGE || 'Thank you. We have your details and someone will follow up soon. Goodbye.');
    vr.hangup();
  }
  res.type('text/xml').send(vr.toString());
});
app.post('/fallback', (_req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  vr.say({ voice: 'Polly.Joanna' }, 'I am sorry, I could not hear a response. Please call again, or leave a message after the tone.');
  vr.record({ maxLength: 120, action: '/voicemail', method: 'POST' });
  res.type('text/xml').send(vr.toString());
});
app.post('/voicemail', (req, res) => {
  fs.appendFileSync(store, `${JSON.stringify({ id: `voicemail_${Date.now()}`, caller: req.body.From || '', recordingUrl: req.body.RecordingUrl || '', createdAt: new Date().toISOString() })}\n`, 'utf8');
  const vr = new twilio.twiml.VoiceResponse(); vr.say('Thank you. Goodbye.');
  res.type('text/xml').send(vr.toString());
});

// Exotel Passthru / Record webhook (supports both GET query params and POST body)
app.all('/exotel/call', (req, res) => {
  const data = { ...req.query, ...req.body };
  const callSid = String(data.CallSid || data.call_sid || '').trim();
  const caller = String(data.CallFrom || data.From || data.caller || '').trim();
  const recordingUrl = cleanRecordingUrl(data.RecordingUrl || data.recording_url);
  const digits = String(data.digits || '').trim().replace(/^"|"$/g, '');
  const to = String(data.CallTo || data.To || '').trim();
  const lang = String(data.lang || '').trim().toLowerCase();

  if (caller || recordingUrl || callSid) {
    const leads = readLeads();
    const existing = callSid ? leads.find(item => item.callSid === callSid) : null;
    if (existing) {
      if (caller && !existing.caller) existing.caller = caller;
      if (to && !existing.to) existing.to = to;
      if (recordingUrl) existing.recordingUrl = recordingUrl;
      if (digits) existing.answers = { ...(existing.answers || {}), menu_choice: digits };
      if (lang) existing.answers = { ...(existing.answers || {}), language: lang };
      if (recordingUrl) {
        existing.answers = { ...(existing.answers || {}), request: 'Voice recording captured' };
      } else if (!existing.answers?.request) {
        existing.answers = { ...(existing.answers || {}), request: digits === '3' ? 'Callback requested' : 'Inbound Exotel call' };
      }
      existing.updatedAt = new Date().toISOString();
      writeLeads(leads);
    } else {
      const lead = {
        id: `exotel_${Date.now()}`,
        source: 'exotel',
        callSid,
        caller,
        to,
        recordingUrl,
        answers: {
          ...(lang ? { language: lang } : {}),
          ...(digits ? { menu_choice: digits } : {}),
          request: recordingUrl ? 'Voice recording captured' : (digits === '3' ? 'Callback requested' : 'Inbound Exotel call')
        },
        createdAt: new Date().toISOString(),
        status: 'new',
        notes: '',
        assignedTo: ''
      };
      fs.appendFileSync(store, `${JSON.stringify(lead)}\n`, 'utf8');
    }
  }
  res.status(200).type('text/plain').send('OK');
});

// Exotel Dynamic Connect URL — round-robin routing across unlimited active telecallers
app.all('/exotel/route', (req, res) => {
  const data = { ...req.query, ...req.body };
  const lang = String(data.lang || '').trim().toLowerCase();
  const callSid = String(data.CallSid || data.call_sid || '').trim();
  const caller = String(data.CallFrom || data.From || '').trim();
  const to = String(data.CallTo || data.To || '').trim();
  const active = readTelecallers().filter(agent => agent.active !== false && agent.phone);

  let pool = active;
  if (lang) {
    const matched = active.filter(agent => Array.isArray(agent.languages) && agent.languages.includes(lang));
    if (matched.length) pool = matched;
  }

  let ordered = [];
  if (pool.length) {
    const start = routingIndex % pool.length;
    routingIndex = (routingIndex + 1) % pool.length;
    ordered = [...pool.slice(start), ...pool.slice(0, start)];
  }

  const assigned = ordered[0] || null;
  if (callSid || caller) {
    const leads = readLeads();
    const existing = callSid ? leads.find(item => item.callSid === callSid) : null;
    if (existing) {
      if (assigned) existing.assignedTo = assigned.name;
      if (lang) existing.answers = { ...(existing.answers || {}), language: lang };
      existing.updatedAt = new Date().toISOString();
      writeLeads(leads);
    } else {
      const lead = {
        id: `exotel_${Date.now()}`,
        source: 'exotel',
        callSid,
        caller,
        to,
        recordingUrl: '',
        answers: {
          ...(lang ? { language: lang } : {}),
          request: assigned ? `Routed to ${assigned.name}` : 'No active telecaller available'
        },
        createdAt: new Date().toISOString(),
        status: 'new',
        notes: '',
        assignedTo: assigned ? assigned.name : ''
      };
      fs.appendFileSync(store, `${JSON.stringify(lead)}\n`, 'utf8');
    }
  }

  res.status(200).json({
    fetch_after_attempt: false,
    destination: {
      numbers: ordered.map(agent => agent.phone)
    },
    record: true,
    recording_channels: 'dual',
    max_ringing_duration: 30,
    music_on_hold: { type: 'operator_tone' }
  });
});

app.get('/leads', (_req, res) => res.json(readLeads()));
app.listen(PORT, () => console.log(`Call lead agent listening on http://localhost:${PORT}`));
