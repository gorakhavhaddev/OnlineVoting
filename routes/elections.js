const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../services/db');
const ai = require('../services/ai');

function normalizePhone(phone) {
  return String(phone || '').trim();
}

function normalizeCode(code) {
  return String(code || '').trim().toUpperCase();
}

function getElectionStatus(election, now = new Date()) {
  if (election.endedEarly || now >= new Date(election.deadline)) return 'ended';
  if (now < new Date(election.startTime)) return 'upcoming';
  return 'live';
}

async function generateUniqueCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    if (!(await db.codeExists(code))) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

// POST /api/elections/create
router.post('/create', async (req, res) => {
  try {
    const adminPhone = normalizePhone(req.body.adminPhone);
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const category = String(req.body.category || 'General').trim() || 'General';
    const startTime = new Date(req.body.startTime);
    const deadline = new Date(req.body.deadline);
    const isRestricted = Boolean(req.body.isRestricted);
    const rawAllowed = Array.isArray(req.body.allowedVoters) ? req.body.allowedVoters : [];
    const allowedVoters = [...new Set(rawAllowed.map(normalizePhone).filter(Boolean))];
    const rawCandidates = Array.isArray(req.body.candidates) ? req.body.candidates : [];

    if (!adminPhone || !title) {
      return res.status(400).json({ message: 'Admin phone number and election title are required.' });
    }
    if (Number.isNaN(startTime.getTime()) || Number.isNaN(deadline.getTime())) {
      return res.status(400).json({ message: 'Valid start time and end time are required.' });
    }
    if (deadline <= startTime) {
      return res.status(400).json({ message: 'End time must be after start time.' });
    }
    if (rawCandidates.length < 2) {
      return res.status(400).json({ message: 'Please add at least 2 candidates.' });
    }

    const seenNames = new Set();
    const candidates = [];
    for (const c of rawCandidates) {
      const name = String(c.name || '').trim();
      const symbol = String(c.symbol || '').trim();
      const tagline = String(c.tagline || '').trim();
      if (!name || !symbol) {
        return res.status(400).json({ message: 'Every candidate must have a name and symbol.' });
      }
      const key = name.toLowerCase();
      if (seenNames.has(key)) {
        return res.status(400).json({ message: `Duplicate candidate name: ${name}` });
      }
      seenNames.add(key);
      candidates.push({ name, symbol, tagline, votes: 0 });
    }

    if (isRestricted && allowedVoters.length === 0) {
      return res.status(400).json({ message: 'Add at least one allowed voter phone number for restricted elections.' });
    }

    const code = await generateUniqueCode();
    const election = await db.createElection({
      adminPhone,
      title,
      description,
      category,
      startTime,
      deadline,
      isRestricted,
      allowedVoters,
      endedEarly: false,
      code,
      candidates
    });

    res.json({ success: true, code, electionId: election._id });
  } catch (err) {
    console.error('Create election error:', err);
    res.status(500).json({ message: 'Failed to create election.' });
  }
});

// POST /api/elections/admin/list
router.post('/admin/list', async (req, res) => {
  try {
    const adminPhone = normalizePhone(req.body.adminPhone);
    if (!adminPhone) {
      return res.status(400).json({ message: 'Admin phone number is required.' });
    }

    const elections = await db.findElectionsByAdmin(adminPhone);
    const now = new Date();
    const list = await Promise.all(elections.map(async (e) => {
      const totalVotes = e.candidates.reduce((sum, c) => sum + (c.votes || 0), 0);
      const timestamps = await db.getVoteTimestampsByElection(e.code);
      const integrity = ai.computeIntegrityAudit(e, timestamps);
      return {
        code: e.code,
        title: e.title,
        description: e.description || '',
        category: e.category || 'General',
        startTime: e.startTime,
        deadline: e.deadline,
        endedEarly: Boolean(e.endedEarly),
        isRestricted: Boolean(e.isRestricted),
        allowedVotersCount: Array.isArray(e.allowedVoters) ? e.allowedVoters.length : 0,
        candidateCount: e.candidates.length,
        totalVotes,
        status: getElectionStatus(e, now),
        integrity,
        candidates: e.candidates
      };
    }));

    res.json({ elections: list });
  } catch (err) {
    console.error('Admin list error:', err);
    res.status(500).json({ message: 'Failed to load admin elections.' });
  }
});

// PATCH /api/elections/:code/manage
router.patch('/:code/manage', async (req, res) => {
  try {
    const code = normalizeCode(req.params.code);
    const adminPhone = normalizePhone(req.body.adminPhone);
    const action = req.body.action;

    const election = await db.findElectionByCode(code);
    if (!election) return res.status(404).json({ message: 'Election not found.' });
    if (election.adminPhone !== adminPhone) {
      return res.status(403).json({ message: 'Unauthorized: admin phone does not match.' });
    }

    const updates = {};
    if (action === 'end_now') {
      updates.endedEarly = true;
      updates.deadline = new Date(election.deadline) > new Date() ? new Date() : election.deadline;
    } else if (action === 'extend_deadline') {
      const newDeadline = new Date(req.body.newDeadline);
      if (Number.isNaN(newDeadline.getTime()) || newDeadline <= new Date(election.startTime)) {
        return res.status(400).json({ message: 'New deadline must be a valid date after start time.' });
      }
      updates.deadline = newDeadline;
      updates.endedEarly = false;
    } else {
      return res.status(400).json({ message: 'Invalid management action.' });
    }

    const updated = await db.updateElection(code, updates);
    res.json({
      success: true,
      code: updated.code,
      deadline: updated.deadline,
      endedEarly: updated.endedEarly,
      status: getElectionStatus(updated)
    });
  } catch (err) {
    console.error('Manage election error:', err);
    res.status(500).json({ message: 'Failed to update election.' });
  }
});

// DELETE /api/elections/:code
router.delete('/:code', async (req, res) => {
  try {
    const code = normalizeCode(req.params.code);
    const adminPhone = normalizePhone(req.body?.adminPhone || req.query?.adminPhone);

    const election = await db.findElectionByCode(code);
    if (!election) return res.status(404).json({ message: 'Election not found.' });
    if (election.adminPhone !== adminPhone) {
      return res.status(403).json({ message: 'Unauthorized: admin phone does not match.' });
    }

    await db.deleteElectionAndUsers(code);
    res.json({ success: true });
  } catch (err) {
    console.error('Delete election error:', err);
    res.status(500).json({ message: 'Failed to delete election.' });
  }
});

// POST /api/elections/check-vote
router.post('/check-vote', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const electionCode = normalizeCode(req.body.electionCode);
    const user = await db.findUser(phoneNumber, electionCode);
    res.json({
      alreadyVoted: Boolean(user && user.hasVoted),
      receiptId: user && user.hasVoted ? (user.receiptId || null) : null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Vote check failed.' });
  }
});

// POST /api/elections/verify-receipt
router.post('/verify-receipt', async (req, res) => {
  try {
    const electionCode = normalizeCode(req.body.electionCode);
    const receiptId = String(req.body.receiptId || '').trim().toUpperCase();
    if (!electionCode || !receiptId) {
      return res.status(400).json({ message: 'Election code and receipt ID are required.' });
    }

    const election = await db.findElectionByCode(electionCode);
    if (!election) return res.status(404).json({ message: 'Election not found.' });

    const user = await db.findUserByReceipt(electionCode, receiptId);
    if (!user) {
      return res.status(404).json({ valid: false, message: 'No recorded ballot matches this receipt ID.' });
    }

    res.json({
      valid: true,
      electionTitle: election.title,
      electionCode: election.code,
      receiptId: user.receiptId,
      votedAt: user.votedAt || null
    });
  } catch (err) {
    console.error('Verify receipt error:', err);
    res.status(500).json({ message: 'Receipt verification failed.' });
  }
});

// POST /api/elections/vote
router.post('/vote', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const electionCode = normalizeCode(req.body.electionCode);
    const candidateName = String(req.body.candidateName || '').trim();

    if (!phoneNumber || !electionCode || !candidateName) {
      return res.status(400).json({ message: 'Phone number, election code, and candidate are required.' });
    }

    const election = await db.findElectionByCode(electionCode);
    if (!election) return res.status(404).json({ message: 'Election not found.' });

    const now = new Date();
    if (now < new Date(election.startTime)) {
      return res.status(403).json({ message: 'Voting has not started yet.' });
    }
    if (election.endedEarly || now > new Date(election.deadline)) {
      return res.status(403).json({ message: 'Voting has ended.' });
    }

    if (phoneNumber === election.adminPhone) {
      return res.status(403).json({ message: 'Admin cannot vote in their own election.' });
    }

    if (election.isRestricted && !(election.allowedVoters || []).includes(phoneNumber)) {
      return res.status(403).json({ message: 'Your phone number is not on the authorized voter list for this election.' });
    }

    const existingUser = await db.findUser(phoneNumber, electionCode);
    if (existingUser && existingUser.hasVoted) {
      return res.status(403).json({ message: 'You have already voted in this election.' });
    }

    const candidate = election.candidates.find((c) => c.name === candidateName);
    if (!candidate) return res.status(404).json({ message: 'Candidate not found.' });

    const receiptId = 'RCP-' + crypto
      .createHash('sha256')
      .update(`${electionCode}:${phoneNumber}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const votedAt = new Date();

    const result = await db.recordVote({ phoneNumber, electionCode, candidateName, receiptId, votedAt });
    if (result.error) {
      return res.status(result.status || 400).json({ message: result.error });
    }

    res.json({ success: true, receiptId, votedAt });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(403).json({ message: 'You have already voted in this election.' });
    }
    console.error('Vote error:', err);
    res.status(500).json({ message: 'Voting failed.' });
  }
});

// POST /api/elections/results
router.post('/results', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const electionCode = normalizeCode(req.body.electionCode);

    const election = await db.findElectionByCode(electionCode);
    if (!election) return res.status(404).json({ message: 'Election not found.' });

    const now = new Date();
    const isAdmin = phoneNumber === election.adminPhone;
    const status = getElectionStatus(election, now);

    if (!isAdmin && status !== 'ended') {
      return res.status(403).json({ message: 'Results will be publicly available after the election deadline.' });
    }

    const totalVotes = election.candidates.reduce((sum, c) => sum + (c.votes || 0), 0);

    res.json({
      election: {
        title: election.title,
        description: election.description || '',
        category: election.category || 'General',
        code: election.code,
        startTime: election.startTime,
        deadline: election.deadline,
        endedEarly: Boolean(election.endedEarly),
        status
      },
      isAdmin,
      totalVotes,
      candidates: election.candidates
    });
  } catch (err) {
    console.error('Error fetching results:', err);
    res.status(500).json({ message: 'Error fetching results.' });
  }
});

// GET /api/elections/:code (keep last among GET routes)
router.get('/:code', async (req, res) => {
  try {
    const code = normalizeCode(req.params.code);
    const election = await db.findElectionByCode(code);
    if (!election) return res.status(404).json({ message: 'Election not found.' });

    const status = getElectionStatus(election);
    res.json({
      code: election.code,
      title: election.title,
      description: election.description || '',
      category: election.category || 'General',
      startTime: election.startTime,
      deadline: election.deadline,
      endedEarly: Boolean(election.endedEarly),
      isRestricted: Boolean(election.isRestricted),
      status,
      candidates: election.candidates.map((c) => ({
        _id: c._id,
        name: c.name,
        symbol: c.symbol,
        tagline: c.tagline || ''
      }))
    });
  } catch (err) {
    console.error('Fetch election error:', err);
    res.status(500).json({ message: 'Error fetching election.' });
  }
});

module.exports = router;
