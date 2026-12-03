const db = require('./db');

// Optional Gemini enhancement when GEMINI_API_KEY is configured in .env.
// Always falls back seamlessly to the built-in local AI engine.
async function tryGeminiPrompt(systemPrompt, userPrompt) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            { role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }
          ],
          generationConfig: { temperature: 0.5, maxOutputTokens: 350 }
        }),
        signal: AbortSignal.timeout(6000)
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? text.trim() : null;
  } catch {
    return null;
  }
}

function getElectionStatus(election, now = new Date()) {
  if (election.endedEarly || now >= new Date(election.deadline)) return 'ended';
  if (now < new Date(election.startTime)) return 'upcoming';
  return 'live';
}

function classifyCategory(prompt) {
  const text = prompt.toLowerCase();
  if (/(student|college|campus|university|class|dean|club|hostel|fest|hackathon)/.test(text)) {
    return 'College / Campus';
  }
  if (/(company|corp|board|team|employee|manager|office|project|department|org)/.test(text)) {
    return 'Organization';
  }
  if (/(society|neighborhood|community|resident|hoa|association|city|committee)/.test(text)) {
    return 'Club / Community';
  }
  return 'General';
}

function cleanTopicTitle(prompt) {
  const cleaned = String(prompt || '')
    .trim()
    .replace(/^(create|make|generate|setup|run)\s+(an?\s+)?(election|poll|vote)\s+(for|about|on)?\s*/i, '')
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'Community Leadership Election';
  return cleaned
    .split(' ')
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

async function suggestElection(prompt) {
  const raw = String(prompt || '').trim();
  const category = classifyCategory(raw);
  const titleBase = cleanTopicTitle(raw);
  const title = /election|poll|vote|award|choice/i.test(titleBase)
    ? titleBase
    : `${titleBase} Election`;

  let durationHours = 24;
  if (/quick|instant|live|meeting|1\s*hour|sprint/i.test(raw)) durationHours = 2;
  else if (/week|7\s*days|annual|general/i.test(raw)) durationHours = 72;

  let description = `Official ${category.toLowerCase()} election for ${titleBase}. Every eligible participant may cast one verified ballot before the deadline; cryptographic receipts are issued automatically upon submission.`;

  const aiDesc = await tryGeminiPrompt(
    'Write a concise 2-sentence professional election description for voters. Return plain text only.',
    `Election title: ${title}. Category: ${category}. User prompt: ${raw}`
  );
  if (aiDesc) description = aiDesc;

  const sampleCandidatesByCategory = {
    'College / Campus': [
      { name: 'Aarav Patel', symbol: '🚀', tagline: 'Innovation, transparent budgets, and stronger campus clubs' },
      { name: 'Sneha Kulkarni', symbol: '🌟', tagline: 'Student welfare, mentorship, and open-door governance' },
      { name: 'Rohan Verma', symbol: '⚡', tagline: 'Faster facilities upgrades and active event support' }
    ],
    Organization: [
      { name: 'Meera Nair', symbol: '🛡️', tagline: 'Clear accountability, cross-team alignment, and sustainable pace' },
      { name: 'Vikram Rao', symbol: '🏆', tagline: 'Outcome-driven execution and transparent quarterly goals' },
      { name: 'Ananya Sen', symbol: '🌱', tagline: 'Inclusive culture, mentorship, and continuous improvement' }
    ],
    'Club / Community': [
      { name: 'Karan Joshi', symbol: '🌱', tagline: 'Greener shared spaces and responsive maintenance' },
      { name: 'Priya Deshmukh', symbol: '🌟', tagline: 'Community safety, transparent accounts, and regular events' },
      { name: 'Devika Iyer', symbol: '🤝', tagline: 'Neighbor-first decisions and faster issue resolution' }
    ],
    General: [
      { name: 'Candidate Alpha', symbol: '🌟', tagline: 'Transparent governance and measurable community progress' },
      { name: 'Candidate Nova', symbol: '🚀', tagline: 'Modern solutions and accountable leadership' }
    ]
  };

  return {
    title,
    category,
    description,
    durationHours,
    suggestedCandidates: sampleCandidatesByCategory[category] || sampleCandidatesByCategory.General,
    engine: process.env.GEMINI_API_KEY ? 'gemini+local' : 'local-ai'
  };
}

async function suggestTagline({ candidateName, symbol, electionTitle, category }) {
  const name = String(candidateName || 'This candidate').trim();
  const title = String(electionTitle || 'this election').trim();
  const cat = String(category || 'General').trim();

  const geminiTagline = await tryGeminiPrompt(
    'Write one punchy campaign tagline under 14 words. Return plain text only without quotes.',
    `Candidate: ${name} (${symbol || ''}). Election: ${title} (${cat}).`
  );
  if (geminiTagline) {
    return { tagline: geminiTagline.replace(/^["']|["']$/g, ''), engine: 'gemini' };
  }

  const templates = {
    'College / Campus': [
      `Empowering every student voice for a stronger ${title}`,
      `Transparent leadership, active campus life, and student-first action`,
      `Fresh ideas, open communication, and real results with ${name}`
    ],
    Organization: [
      `Accountable leadership, clear priorities, and collaborative growth`,
      `Building trust, speed, and measurable impact across every team`,
      `Practical vision and transparent execution for ${title}`
    ],
    'Club / Community': [
      `Stronger community bonds, transparent decisions, and responsive action`,
      `Putting members first with fairness, clarity, and dedication`,
      `Together for a safer, cleaner, and more active community`
    ],
    General: [
      `Committed to transparency, fairness, and measurable progress`,
      `Focused on real impact, open dialogue, and trusted leadership`,
      `A clear vision and accountable service for every voter`
    ]
  };

  const pool = templates[cat] || templates.General;
  const hash = [...name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return { tagline: pool[hash % pool.length], engine: 'local-ai' };
}

function computeIntegrityAudit(election, timestamps) {
  const now = new Date();
  const parsed = timestamps
    .map((t) => new Date(t).getTime())
    .filter((ms) => !Number.isNaN(ms))
    .sort((a, b) => a - b);

  let maxBurstPerMinute = 0;
  let burstWindows = 0;
  let left = 0;
  for (let right = 0; right < parsed.length; right++) {
    while (parsed[right] - parsed[left] > 60000) left++;
    const count = right - left + 1;
    if (count > maxBurstPerMinute) maxBurstPerMinute = count;
    if (count >= 8 && right === parsed.length - 1) burstWindows++;
  }

  // Sliding check for high-velocity 60s spikes (>= 8 votes within 60s in a small/medium poll)
  const flags = [];
  let score = 100;

  if (maxBurstPerMinute >= 10) {
    score -= 18;
    flags.push(`High-velocity spike detected (${maxBurstPerMinute} ballots within 60 seconds).`);
  } else if (maxBurstPerMinute >= 5 && parsed.length >= 10) {
    score -= 6;
    flags.push(`Moderate voting burst observed (${maxBurstPerMinute} ballots in 1 minute).`);
  } else {
    flags.push('Ballot arrival cadence looks natural with no suspicious burst spikes.');
  }

  if (election.isRestricted) {
    flags.push(`Whitelist access control active (${(election.allowedVoters || []).length} authorized voters).`);
  } else {
    flags.push('Open code-based access; one-vote-per-phone index & SHA-256 receipts active.');
  }

  const startMs = new Date(election.startTime).getTime();
  const endMs = new Date(election.deadline).getTime();
  const activeMs = Math.max(1, Math.min(now.getTime(), endMs) - startMs);
  const hoursElapsed = Math.max(0.05, activeMs / 3600000);
  const votesPerHour = parsed.length > 0 ? Number((parsed.length / hoursElapsed).toFixed(2)) : 0;

  const statusLabel = score >= 90 ? 'Healthy' : score >= 75 ? 'Watch' : 'Alert';

  return {
    score,
    statusLabel,
    maxBurstPerMinute,
    votesPerHour,
    recordedTimestamps: parsed.length,
    flags
  };
}

async function analyzeElectionResults(election) {
  const candidates = Array.isArray(election.candidates) ? election.candidates : [];
  const totalVotes = candidates.reduce((s, c) => s + (c.votes || 0), 0);
  const sorted = [...candidates].sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const status = getElectionStatus(election);

  const timestamps = await db.getVoteTimestampsByElection(election.code);
  const integrity = computeIntegrityAudit(election, timestamps);

  let competitiveness = 'Awaiting Votes';
  let marginVotes = 0;
  let marginPercent = 0;
  let summary = 'No ballots have been cast yet. Share the election code or voting link to start collecting responses.';

  if (totalVotes > 0 && sorted.length > 0) {
    const first = sorted[0];
    const second = sorted[1];
    const topVotes = first.votes || 0;
    const winners = sorted.filter((c) => (c.votes || 0) === topVotes);

    if (winners.length > 1) {
      competitiveness = 'Deadlock Tie';
      const names = winners.map((w) => w.name).join(' and ');
      summary = `${names} are currently tied at ${topVotes} vote${topVotes === 1 ? '' : 's'} each (${((topVotes / totalVotes) * 100).toFixed(1)}% share).`;
    } else if (second) {
      marginVotes = topVotes - (second.votes || 0);
      marginPercent = Number(((marginVotes / totalVotes) * 100).toFixed(1));
      if (marginPercent >= 35) competitiveness = 'Landslide Lead';
      else if (marginPercent >= 15) competitiveness = 'Clear Majority';
      else if (marginPercent >= 5) competitiveness = 'Competitive Race';
      else competitiveness = 'Photo Finish';

      const verb = status === 'ended' ? 'won' : 'leads';
      summary = `${first.name} ${verb} with ${topVotes} of ${totalVotes} vote${totalVotes === 1 ? '' : 's'} (${((topVotes / totalVotes) * 100).toFixed(1)}%), ahead of ${second.name} by ${marginVotes} vote${marginVotes === 1 ? '' : 's'} (${marginPercent} percentage points — ${competitiveness}).`;
    } else {
      competitiveness = 'Uncontested';
      summary = `${first.name} holds all ${totalVotes} cast vote${totalVotes === 1 ? '' : 's'}.`;
    }
  }

  let turnoutPercent = null;
  if (election.isRestricted && Array.isArray(election.allowedVoters) && election.allowedVoters.length > 0) {
    turnoutPercent = Number(((totalVotes / election.allowedVoters.length) * 100).toFixed(1));
  }

  const aiNarrative = await tryGeminiPrompt(
    'Summarize this election outcome concisely in 2 sentences based strictly on the provided numbers. Return plain text only.',
    `Title: ${election.title}. Status: ${status}. Total votes: ${totalVotes}. Candidates: ${sorted.map((c) => `${c.name}: ${c.votes || 0}`).join(', ')}. Integrity score: ${integrity.score}/100.`
  );

  return {
    summary: aiNarrative || summary,
    competitiveness,
    marginVotes,
    marginPercent,
    turnoutPercent,
    integrity,
    recommendations: buildRecommendations(election, totalVotes, status, turnoutPercent, integrity),
    engine: aiNarrative ? 'gemini+local' : 'local-ai'
  };
}

function buildRecommendations(election, totalVotes, status, turnoutPercent, integrity) {
  const recs = [];
  if (status === 'upcoming') {
    recs.push('Voting window has not opened yet — share the direct voting link ahead of the start time.');
  } else if (status === 'live') {
    if (totalVotes === 0) {
      recs.push('No votes recorded yet. Copy and share the voting link from the Admin Console.');
    } else if (turnoutPercent !== null && turnoutPercent < 50) {
      recs.push(`Whitelist turnout is ${turnoutPercent}%. Consider sending a reminder before ${new Date(election.deadline).toLocaleString()}.`);
    } else {
      recs.push('Turnout is progressing smoothly. Keep Auto-Refresh enabled to watch live updates.');
    }
  } else {
    recs.push('Election is closed. Export the CSV report for archival or audit records.');
  }
  if (integrity.score < 90) {
    recs.push('Review the voting burst window in the Integrity Audit before finalizing results.');
  }
  return recs;
}

async function chatAssistant({ message, contextCode }) {
  const q = String(message || '').trim();
  if (!q) {
    return { reply: 'Ask me anything about creating elections, voting, verifying receipts, or checking an election code!' };
  }

  // Extract any 6-char candidate codes from message (plus contextCode) and look up a matching election
  const tokens = q.match(/\b[A-Z0-9]{6}\b/gi) || [];
  const candidatesToTry = [...new Set([...tokens, contextCode].map((c) => String(c || '').trim().toUpperCase()).filter(Boolean))];
  let election = null;
  for (const code of candidatesToTry) {
    election = await db.findElectionByCode(code);
    if (election) break;
  }

  const lower = q.toLowerCase();

  // Direct context-aware answer if user asks about a specific election
  if (election && /(status|when|start|end|deadline|candidate|who|code|info|detail|restrict|whitelist)/i.test(lower)) {
    const status = getElectionStatus(election);
    const names = election.candidates.map((c) => `${c.symbol} ${c.name}`).join(', ');
    const access = election.isRestricted ? 'Restricted to whitelisted voter phone numbers' : 'Open to anyone with the election code';
    return {
      reply: `Election "${election.title}" (${election.code}) is currently ${status.toUpperCase()}.\n• Category: ${election.category || 'General'}\n• Window: ${new Date(election.startTime).toLocaleString()} → ${new Date(election.deadline).toLocaleString()}\n• Access: ${access}\n• Candidates (${election.candidates.length}): ${names}`,
      electionCode: election.code
    };
  }

  // Check Gemini if available
  const geminiContext = election
    ? `Active election context: ${election.title} (${election.code}), status=${getElectionStatus(election)}, candidates=${election.candidates.length}, restricted=${Boolean(election.isRestricted)}. Never reveal vote counts.`
    : 'No active election code provided.';

  const geminiReply = await tryGeminiPrompt(
    `You are the AI Voting Assistant for "Voting App" developed by Gorakh Avhad. Answer concisely in 2-4 sentences. Features: Create Election (with optional voter whitelist & AI copilot), Cast Vote (phone + 6-char code, confirmation modal, SHA-256 RCP- receipt), Verify Receipt on Dashboard, Admin Console (manage/extend/close/delete), Results Analytics (Bar & Doughnut charts, AI Insights, Integrity Audit, CSV export). ${geminiContext}`,
    q
  );
  if (geminiReply) {
    return { reply: geminiReply, electionCode: election?.code || null, engine: 'gemini' };
  }

  // Built-in intelligent intent router
  if (/(who|developer|author|created|made|built|gorakh)/.test(lower)) {
    return {
      reply: 'Voting App was developed by Gorakh Avhad as a secure, full-stack digital voting platform featuring one-vote-per-voter enforcement, cryptographic receipts, an Admin Console, and built-in AI election intelligence.'
    };
  }
  if (/(receipt|verify|rcp-|proof|confirm)/.test(lower)) {
    return {
      reply: 'Every vote generates a unique SHA-256 receipt ID (e.g. RCP-XXXXXXXXXXXX). Go to the Dashboard and enter your Election Code + Receipt ID in "Verify a Vote Receipt" to confirm your ballot was counted without exposing who you voted for.'
    };
  }
  if (/(how to vote|cast|ballot|vote\b)/.test(lower)) {
    return {
      reply: 'Open the Vote page, enter your phone number and the 6-character election code, click "Load Ballot", choose your candidate, and confirm in the modal. You will immediately receive a verifiable vote receipt.'
    };
  }
  if (/(create|new election|setup|make.*poll|candidate)/.test(lower)) {
    return {
      reply: 'Go to Create Election, fill in your admin phone number, title, and schedule (or use "AI Auto-Fill" to draft them from a topic), add at least 2 candidates on Step 2, and publish to receive your shareable code and link.'
    };
  }
  if (/(admin|manage|extend|close|end early|delete)/.test(lower)) {
    return {
      reply: 'Open the Admin Console and enter your admin phone number to list all your elections. From there you can copy share links, view live results anytime, extend deadlines, end an election early, or delete a poll.'
    };
  }
  if (/(result|winner|chart|csv|export|tie)/.test(lower)) {
    return {
      reply: 'Admins can view live results anytime via the Admin Console or Results page. Public voters unlock results automatically after the deadline. The Results page includes Bar & Doughnut charts, AI Insights, an Integrity Audit score, and CSV export.'
    };
  }
  if (/(whitelist|restrict|allowed|private)/.test(lower)) {
    return {
      reply: 'When creating an election, enable "Restrict to Authorized Voter Whitelist" and list allowed voter phone numbers. Any phone number outside that list will be blocked from submitting a ballot.'
    };
  }
  if (/(ai|smart|fraud|anomaly|integrity|insight)/.test(lower)) {
    return {
      reply: 'Our built-in AI provides 4 capabilities: (1) AI Election Setup & Candidate Tagline Copilot on Create/Candidates, (2) AI Results Executive Summary & Competitiveness Analysis, (3) AI Ballot Velocity Integrity Audit, and (4) this 24/7 Ballot Assistant.'
    };
  }

  return {
    reply: 'I can help you with creating elections, casting a vote, verifying RCP- receipts, using the Admin Console, or checking an election code (just include the 6-character code in your question!).',
    electionCode: election?.code || null,
    engine: 'local-ai'
  };
}

module.exports = {
  suggestElection,
  suggestTagline,
  analyzeElectionResults,
  computeIntegrityAudit,
  chatAssistant
};
