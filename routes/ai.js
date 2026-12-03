const express = require('express');
const router = express.Router();
const db = require('../services/db');
const ai = require('../services/ai');

function normalizePhone(phone) {
  return String(phone || '').trim();
}

function normalizeCode(code) {
  return String(code || '').trim().toUpperCase();
}

// POST /api/ai/suggest-election
router.post('/suggest-election', async (req, res) => {
  try {
    const prompt = String(req.body.prompt || '').trim();
    if (!prompt) {
      return res.status(400).json({ message: 'Please enter a short election topic or prompt.' });
    }
    const suggestion = await ai.suggestElection(prompt);
    res.json(suggestion);
  } catch (err) {
    console.error('AI suggest-election error:', err);
    res.status(500).json({ message: 'Failed to generate AI election suggestion.' });
  }
});

// POST /api/ai/suggest-tagline
router.post('/suggest-tagline', async (req, res) => {
  try {
    const suggestion = await ai.suggestTagline({
      candidateName: req.body.candidateName,
      symbol: req.body.symbol,
      electionTitle: req.body.electionTitle,
      category: req.body.category
    });
    res.json(suggestion);
  } catch (err) {
    console.error('AI suggest-tagline error:', err);
    res.status(500).json({ message: 'Failed to generate tagline.' });
  }
});

// POST /api/ai/analyze-results
router.post('/analyze-results', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const electionCode = normalizeCode(req.body.electionCode);
    const election = await db.findElectionByCode(electionCode);
    if (!election) return res.status(404).json({ message: 'Election not found.' });

    const now = new Date();
    const isAdmin = phoneNumber === election.adminPhone;
    const ended = Boolean(election.endedEarly) || now >= new Date(election.deadline);

    if (!isAdmin && !ended) {
      return res.status(403).json({ message: 'AI result insights unlock after the election deadline.' });
    }

    const analysis = await ai.analyzeElectionResults(election);
    res.json(analysis);
  } catch (err) {
    console.error('AI analyze-results error:', err);
    res.status(500).json({ message: 'Failed to analyze election results.' });
  }
});

// POST /api/ai/chat
router.post('/chat', async (req, res) => {
  try {
    const response = await ai.chatAssistant({
      message: req.body.message,
      contextCode: req.body.contextCode
    });
    res.json(response);
  } catch (err) {
    console.error('AI chat error:', err);
    res.status(500).json({ message: 'AI assistant is temporarily unavailable.' });
  }
});

module.exports = router;
