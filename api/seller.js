// Vercel Serverless Function: /api/seller (Profile + Save, supports multi-application per mobile)
const { MongoClient } = require('mongodb');
const fs = require('fs');
const path = require('path');

const MONGO_URI = process.env.MONGODB_URI || "mongodb+srv://developerhoocai_db_user:LKceBXsQtnzRje1F@dev-db.vqbk2xw.mongodb.net/apnazo_dev?retryWrites=true&w=majority";
let cachedClient = null;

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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const isVercel = process.env.VERCEL === '1';
  const targetDir = isVercel ? '/tmp' : path.join(process.cwd(), 'data');
  const targetFile = path.join(targetDir, 'sellers.json');
  const bundledFile = path.join(process.cwd(), 'data', 'sellers.json');

  function readSellers() {
    if (fs.existsSync(targetFile)) {
      try { return JSON.parse(fs.readFileSync(targetFile, 'utf8') || '[]'); } catch (e) {}
    }
    if (fs.existsSync(bundledFile)) {
      try { return JSON.parse(fs.readFileSync(bundledFile, 'utf8') || '[]'); } catch (e) {}
    }
    return [];
  }

  function writeSellers(data) {
    try {
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(targetFile, JSON.stringify(data, null, 2), 'utf8');
      if (!isVercel && fs.existsSync(bundledFile)) {
        fs.writeFileSync(bundledFile, JSON.stringify(data, null, 2), 'utf8');
      }
    } catch(e) {}
  }

  if (req.method === 'GET') {
    const mobile = (req.query && req.query.mobile ? String(req.query.mobile) : '').trim();
    const id = (req.query && req.query.id ? String(req.query.id) : '').trim();
    if (!mobile && !id) {
      return res.status(400).json({ success: false, error: 'mobile or id parameter required.' });
    }

    const db = await getDB();
    let matching = [];
    if (db) {
      try {
        const query = id ? { id } : { mobile };
        matching = await db.collection('sellers').find(query).sort({ updatedAt: -1, createdAt: -1 }).toArray();
        matching = matching.map(s => { delete s._id; return s; });
      } catch(e) {}
    }
    if (matching.length === 0) {
      const sellers = readSellers();
      matching = id ? sellers.filter(s => s.id === id) : sellers.filter(s => s.mobile === mobile);
    }

    if (matching.length > 0) {
      const submitted = matching.find(s => s.submitted);
      return res.status(200).json({ success: true, seller: submitted || matching[0], applications: matching });
    } else {
      return res.status(404).json({ success: false, error: 'Seller not found.' });
    }
  }

  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch(e){ body = {}; }
      }
      const sellers = readSellers();
      const mobile = String(body.mobile || (body.basics && body.basics.mobile) || '').trim();
      if (!mobile) {
        return res.status(400).json({ success: false, error: 'Mobile number required.' });
      }

      const now = new Date().toISOString();
      let existingIndex = -1;
      if (body.id && !body.isNewApplication) {
        existingIndex = sellers.findIndex(s => s.id === body.id);
      } else if (!body.id && !body.isNewApplication) {
        existingIndex = sellers.findIndex(s => s.mobile === mobile && !s.submitted);
      }

      const existing = existingIndex >= 0 ? sellers[existingIndex] : null;
      const appId = (existing && existing.id) || body.id || `APN-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

      const updatedRecord = {
        ...(existing || {}),
        ...body,
        id: appId,
        mobile,
        status: body.status || (body.submitted ? 'Pending Admin Review' : (existing && existing.status) || 'Pending Admin Review'),
        decision: body.decision || (body.submitted ? 'AMBER' : (existing && existing.decision) || 'AMBER'),
        tier: body.tier || (body.submitted ? 'UNDER_REVIEW' : (existing && existing.tier) || 'UNDER_REVIEW'),
        createdAt: (existing && existing.createdAt) || now,
        updatedAt: now
      };
      delete updatedRecord.isNewApplication;

      if (existingIndex >= 0) {
        sellers[existingIndex] = updatedRecord;
      } else {
        sellers.unshift(updatedRecord);
      }
      writeSellers(sellers);

      const db = await getDB();
      if (db) {
        try {
          await db.collection('sellers').replaceOne({ id: appId }, updatedRecord, { upsert: true });
        } catch(e) {}
      }

      return res.status(200).json({ success: true, seller: updatedRecord });
    } catch(err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
