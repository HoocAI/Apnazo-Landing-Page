// Vercel Serverless Function: /api/doc-links & /api/admin/doc-links (APN-005)
const { MongoClient } = require('mongodb');
const fs = require('fs');
const path = require('path');

const VALID_TOKEN = 'apnazo_secure_session_token_2026_x7k';
const MONGO_URI = process.env.MONGODB_URI || "mongodb+srv://developerhoocai_db_user:LKceBXsQtnzRje1F@dev-db.vqbk2xw.mongodb.net/apnazo_dev?retryWrites=true&w=majority";
let cachedClient = null;

const DEFAULT_DOC_MODULES = [
  { id: 'driving_licence', name: 'Commercial Driving Licence', step: 6, description: 'Taxi, Auto & Commercial Fleet Drivers' },
  { id: 'vehicle_rc', name: 'Vehicle Registration Certificate (RC)', step: 6, description: 'Commercial Vehicle Permit & RC Copy' },
  { id: 'fssai_licence', name: 'FSSAI Food Safety Licence', step: 6, description: 'Food, Grocery, Restaurant & Bakery' },
  { id: 'trade_licence', name: 'Trade / Municipal Commercial Licence', step: 6, description: 'Retail, Fashion, Electronics & General' },
  { id: 'skill_certificate', name: 'National Skill / Vocational Certificate', step: 6, description: 'Home Services & Technicians' },
  { id: 'pan_card', name: 'PAN Card Verification', step: 4, description: 'Legal Entity PAN Verification' },
  { id: 'gst_registration', name: 'GST Registration Certificate', step: 4, description: 'Registered GSTIN Verification' },
  { id: 'genuine_business_proof', name: 'Genuine Business Proof (Udyam / Shop Act)', step: 4, description: 'Alternative Proof for Non-GST Sellers' },
  { id: 'bank_proof', name: 'Bank Proof (Cheque / Passbook)', step: 5, description: 'Payout Settlement Bank Verification' }
];

function isValidHttpUrl(str) {
  try {
    const u = new URL(str);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function isAdminAuth(req) {
  const authHeader = req.headers['authorization'] || '';
  const cookieHeader = req.headers['cookie'] || '';
  const token = authHeader.replace('Bearer ', '').trim();
  return token === VALID_TOKEN || token.startsWith('adm_tok_') || cookieHeader.includes(`apnazo_admin_session=${VALID_TOKEN}`);
}

async function getDB() {
  try {
    if (!cachedClient) {
      cachedClient = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
      await cachedClient.connect();
    }
    return cachedClient.db(process.env.DB_NAME || 'apnazo_dev');
  } catch (e) {
    return null;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const isVercel = process.env.VERCEL === '1';
  const targetDir = isVercel ? '/tmp' : path.join(process.cwd(), 'data');
  const targetFile = path.join(targetDir, 'doc_links.json');
  const bundledFile = path.join(process.cwd(), 'data', 'doc_links.json');

  async function readConfig() {
    const db = await getDB();
    if (db) {
      try {
        const doc = await db.collection('doc_registration_links').findOne({ _id: 'global_config' });
        if (doc) {
          return {
            modules: Array.isArray(doc.modules) && doc.modules.length ? doc.modules : [...DEFAULT_DOC_MODULES],
            links: Array.isArray(doc.links) ? doc.links : [],
            auditLogs: Array.isArray(doc.auditLogs) ? doc.auditLogs : []
          };
        }
      } catch(e) {}
    }
    if (fs.existsSync(targetFile)) {
      try {
        const d = JSON.parse(fs.readFileSync(targetFile, 'utf8') || '{}');
        return {
          modules: Array.isArray(d.modules) && d.modules.length ? d.modules : [...DEFAULT_DOC_MODULES],
          links: Array.isArray(d.links) ? d.links : [],
          auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs : []
        };
      } catch(e) {}
    }
    if (fs.existsSync(bundledFile)) {
      try {
        const d = JSON.parse(fs.readFileSync(bundledFile, 'utf8') || '{}');
        return {
          modules: Array.isArray(d.modules) && d.modules.length ? d.modules : [...DEFAULT_DOC_MODULES],
          links: Array.isArray(d.links) ? d.links : [],
          auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs : []
        };
      } catch(e) {}
    }
    return { modules: [...DEFAULT_DOC_MODULES], links: [], auditLogs: [] };
  }

  async function saveConfig(cfg) {
    const payload = {
      modules: cfg.modules,
      links: cfg.links,
      auditLogs: (cfg.auditLogs || []).slice(0, 200),
      updatedAt: new Date().toISOString()
    };
    const db = await getDB();
    if (db) {
      try {
        await db.collection('doc_registration_links').updateOne({ _id: 'global_config' }, { $set: payload }, { upsert: true });
      } catch(e) {}
    }
    try {
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(targetFile, JSON.stringify(payload, null, 2), 'utf8');
      if (!isVercel && fs.existsSync(bundledFile)) {
        fs.writeFileSync(bundledFile, JSON.stringify(payload, null, 2), 'utf8');
      }
    } catch(e) {}
    return payload;
  }

  const url = req.url || '';
  const action = (req.query && req.query.action) || '';

  if (req.method === 'GET') {
    const cfg = await readConfig();
    if (url.includes('/admin/') || (req.query && req.query.admin === '1')) {
      if (!isAdminAuth(req)) {
        return res.status(401).json({ success: false, error: 'Unauthorized: Admin authentication required.' });
      }
      return res.status(200).json({ success: true, ...cfg });
    }
    const activeLinks = (cfg.links || []).filter(l => l.is_enabled && isValidHttpUrl(l.registration_url));
    return res.status(200).json({ success: true, links: activeLinks, modules: cfg.modules || [] });
  }

  if (req.method === 'POST') {
    if (!isAdminAuth(req)) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Admin authentication required.' });
    }
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch(e){ body = {}; }
    }
    const cfg = await readConfig();
    const now = new Date().toISOString();
    const adminActor = body.updated_by || 'admin@apnazo.com';

    if (action === 'toggle' || url.includes('/toggle')) {
      const idx = cfg.links.findIndex(l => l.id === body.id || l.module_id === body.module_id);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Configuration not found.' });
      cfg.links[idx].is_enabled = Boolean(body.is_enabled);
      cfg.links[idx].updated_at = now;
      cfg.links[idx].updated_by = adminActor;
      cfg.auditLogs.unshift({ timestamp: now, action: cfg.links[idx].is_enabled ? 'ENABLED' : 'DISABLED', module_id: cfg.links[idx].module_id, updated_by: adminActor, details: `Visibility set to ${cfg.links[idx].is_enabled}` });
      await saveConfig(cfg);
      return res.status(200).json({ success: true, link: cfg.links[idx], ...cfg });
    }

    if (action === 'delete' || url.includes('/delete')) {
      const target = cfg.links.find(l => l.id === body.id || l.module_id === body.module_id);
      if (!target) return res.status(404).json({ success: false, error: 'Configuration not found.' });
      cfg.links = cfg.links.filter(l => l.id !== target.id);
      cfg.auditLogs.unshift({ timestamp: now, action: 'REMOVED', module_id: target.module_id, updated_by: adminActor, details: `Removed link ${target.registration_url}` });
      await saveConfig(cfg);
      return res.status(200).json({ success: true, ...cfg });
    }

    if (action === 'add-module' || url.includes('doc-modules')) {
      const name = String(body.name || '').trim();
      const id = String(body.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).trim();
      if (!name || !id) return res.status(400).json({ success: false, error: 'Module name is required.' });
      if (cfg.modules.some(m => m.id === id)) return res.status(400).json({ success: false, error: 'Module already exists.' });
      cfg.modules.push({ id, name, step: Number(body.step) || 6, description: String(body.description || '').trim() });
      cfg.auditLogs.unshift({ timestamp: now, action: 'MODULE_ADDED', module_id: id, updated_by: adminActor, details: `Created module ${name}` });
      await saveConfig(cfg);
      return res.status(200).json({ success: true, ...cfg });
    }

    // Create / Update link
    const moduleId = String(body.module_id || '').trim();
    const heading = String(body.heading || '').trim();
    const description = String(body.description || '').trim();
    const buttonLabel = String(body.button_label || 'Apply Now').trim();
    const registrationUrl = String(body.registration_url || '').trim();
    const isEnabled = body.is_enabled !== false;
    const openBehaviour = body.open_behaviour === 'external' ? 'external' : 'new_tab';
    const displayPosition = body.display_position === 'after_upload' ? 'after_upload' : 'before_upload';

    if (!moduleId) return res.status(400).json({ success: false, error: 'Document module is required.' });
    if (!heading) return res.status(400).json({ success: false, error: 'Section heading is required.' });
    if (!isValidHttpUrl(registrationUrl)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid official registration URL starting with https:// or http://' });
    }

    const existingIdx = cfg.links.findIndex(l => (body.id && l.id === body.id) || l.module_id === moduleId);
    let savedLink;
    if (existingIdx >= 0) {
      savedLink = {
        ...cfg.links[existingIdx],
        module_id: moduleId,
        heading,
        description,
        button_label: buttonLabel,
        registration_url: registrationUrl,
        is_enabled: isEnabled,
        open_behaviour: openBehaviour,
        display_position: displayPosition,
        updated_at: now,
        updated_by: adminActor
      };
      cfg.links[existingIdx] = savedLink;
    } else {
      savedLink = {
        id: `drl_${Date.now()}`,
        module_id: moduleId,
        heading,
        description,
        button_label: buttonLabel,
        registration_url: registrationUrl,
        is_enabled: isEnabled,
        open_behaviour: openBehaviour,
        display_position: displayPosition,
        created_at: now,
        updated_at: now,
        updated_by: adminActor
      };
      cfg.links.push(savedLink);
    }

    cfg.auditLogs.unshift({
      timestamp: now,
      action: existingIdx >= 0 ? 'UPDATED' : 'CREATED',
      module_id: moduleId,
      updated_by: adminActor,
      details: `URL: ${registrationUrl} (${isEnabled ? 'Enabled' : 'Disabled'})`
    });
    await saveConfig(cfg);
    return res.status(200).json({ success: true, link: savedLink, ...cfg });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
