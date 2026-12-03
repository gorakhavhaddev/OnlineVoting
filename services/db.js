const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Election = require('../models/Election');
const User = require('../models/User');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');

let mode = 'local'; // 'mongodb' | 'local'

function ensureLocalStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ elections: [], users: [] }, null, 2), 'utf8');
  }
}

function readLocalStore() {
  ensureLocalStore();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      elections: Array.isArray(parsed.elections) ? parsed.elections : [],
      users: Array.isArray(parsed.users) ? parsed.users : []
    };
  } catch {
    return { elections: [], users: [] };
  }
}

function writeLocalStore(data) {
  ensureLocalStore();
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
}

async function initDatabase(mongoUri) {
  const uri = String(mongoUri || '').trim();
  if (uri) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      mode = 'mongodb';
      console.log('✅ MongoDB connected');
      return mode;
    } catch (err) {
      console.warn('⚠️ MongoDB unavailable, falling back to local JSON store:', err.message);
    }
  }
  ensureLocalStore();
  mode = 'local';
  console.log('✅ Local JSON database ready at data/database.json');
  return mode;
}

function getDbMode() {
  return mode;
}

async function codeExists(code) {
  if (mode === 'mongodb') {
    return Boolean(await Election.exists({ code }));
  }
  const db = readLocalStore();
  return db.elections.some((e) => e.code === code);
}

async function createElection(electionData) {
  if (mode === 'mongodb') {
    const election = new Election(electionData);
    await election.save();
    return election.toObject();
  }
  const db = readLocalStore();
  const doc = {
    _id: crypto.randomUUID(),
    ...electionData,
    startTime: new Date(electionData.startTime).toISOString(),
    deadline: new Date(electionData.deadline).toISOString(),
    endedEarly: Boolean(electionData.endedEarly),
    candidates: (electionData.candidates || []).map((c) => ({
      _id: crypto.randomUUID(),
      name: c.name,
      symbol: c.symbol,
      tagline: c.tagline || '',
      votes: c.votes || 0
    })),
    createdAt: new Date().toISOString()
  };
  db.elections.push(doc);
  writeLocalStore(db);
  return doc;
}

async function findElectionByCode(code) {
  if (mode === 'mongodb') {
    const doc = await Election.findOne({ code });
    return doc ? doc.toObject() : null;
  }
  const db = readLocalStore();
  return db.elections.find((e) => e.code === code) || null;
}

async function findElectionsByAdmin(adminPhone) {
  if (mode === 'mongodb') {
    const docs = await Election.find({ adminPhone }).sort({ createdAt: -1, _id: -1 });
    return docs.map((d) => d.toObject());
  }
  const db = readLocalStore();
  return db.elections
    .filter((e) => e.adminPhone === adminPhone)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function updateElection(code, updates) {
  if (mode === 'mongodb') {
    const doc = await Election.findOneAndUpdate({ code }, { $set: updates }, { new: true });
    return doc ? doc.toObject() : null;
  }
  const db = readLocalStore();
  const idx = db.elections.findIndex((e) => e.code === code);
  if (idx === -1) return null;
  db.elections[idx] = { ...db.elections[idx], ...updates };
  writeLocalStore(db);
  return db.elections[idx];
}

async function deleteElectionAndUsers(code) {
  if (mode === 'mongodb') {
    await Election.deleteOne({ code });
    await User.deleteMany({ electionCode: code });
    return;
  }
  const db = readLocalStore();
  db.elections = db.elections.filter((e) => e.code !== code);
  db.users = db.users.filter((u) => u.electionCode !== code);
  writeLocalStore(db);
}

async function findUser(phoneNumber, electionCode) {
  if (mode === 'mongodb') {
    const doc = await User.findOne({ phoneNumber, electionCode });
    return doc ? doc.toObject() : null;
  }
  const db = readLocalStore();
  return db.users.find((u) => u.phoneNumber === phoneNumber && u.electionCode === electionCode) || null;
}

async function findUserByReceipt(electionCode, receiptId) {
  if (mode === 'mongodb') {
    const doc = await User.findOne({ electionCode, receiptId, hasVoted: true });
    return doc ? doc.toObject() : null;
  }
  const db = readLocalStore();
  return db.users.find((u) => u.electionCode === electionCode && u.receiptId === receiptId && u.hasVoted) || null;
}

async function recordVote({ phoneNumber, electionCode, candidateName, receiptId, votedAt }) {
  if (mode === 'mongodb') {
    const election = await Election.findOne({ code: electionCode });
    if (!election) return { error: 'Election not found', status: 404 };
    const candidate = election.candidates.find((c) => c.name === candidateName);
    if (!candidate) return { error: 'Candidate not found', status: 404 };

    let user = await User.findOne({ phoneNumber, electionCode });
    if (user && user.hasVoted) {
      return { error: 'You have already voted in this election.', status: 403 };
    }
    if (!user) {
      user = new User({ phoneNumber, electionCode, hasVoted: true, receiptId, votedAt });
    } else {
      user.hasVoted = true;
      user.receiptId = receiptId;
      user.votedAt = votedAt;
    }

    candidate.votes += 1;
    await user.save();
    await election.save();
    return { success: true };
  }

  const db = readLocalStore();
  const election = db.elections.find((e) => e.code === electionCode);
  if (!election) return { error: 'Election not found', status: 404 };
  const candidate = election.candidates.find((c) => c.name === candidateName);
  if (!candidate) return { error: 'Candidate not found', status: 404 };

  const existingUser = db.users.find((u) => u.phoneNumber === phoneNumber && u.electionCode === electionCode);
  if (existingUser && existingUser.hasVoted) {
    return { error: 'You have already voted in this election.', status: 403 };
  }

  if (existingUser) {
    existingUser.hasVoted = true;
    existingUser.receiptId = receiptId;
    existingUser.votedAt = votedAt.toISOString();
  } else {
    db.users.push({
      _id: crypto.randomUUID(),
      phoneNumber,
      electionCode,
      hasVoted: true,
      receiptId,
      votedAt: votedAt.toISOString()
    });
  }

  candidate.votes = (candidate.votes || 0) + 1;
  writeLocalStore(db);
  return { success: true };
}

async function getVoteTimestampsByElection(electionCode) {
  if (mode === 'mongodb') {
    const docs = await User.find({ electionCode, hasVoted: true }, { votedAt: 1, _id: 0 }).lean();
    return docs.map((d) => d.votedAt).filter(Boolean);
  }
  const db = readLocalStore();
  return db.users
    .filter((u) => u.electionCode === electionCode && u.hasVoted && u.votedAt)
    .map((u) => u.votedAt);
}

module.exports = {
  initDatabase,
  getDbMode,
  codeExists,
  createElection,
  findElectionByCode,
  findElectionsByAdmin,
  updateElection,
  deleteElectionAndUsers,
  findUser,
  findUserByReceipt,
  recordVote,
  getVoteTimestampsByElection
};
