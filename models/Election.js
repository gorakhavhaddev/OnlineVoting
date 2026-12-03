
const mongoose = require('mongoose');

const candidateSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  symbol: { type: String, required: true, trim: true },
  tagline: { type: String, default: '', trim: true },
  votes: { type: Number, default: 0 }
});

const electionSchema = new mongoose.Schema({
  adminPhone: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '', trim: true },
  category: { type: String, default: 'General', trim: true },
  code: { type: String, unique: true, uppercase: true, trim: true },
  startTime: { type: Date, required: true },
  deadline: { type: Date, required: true },
  isRestricted: { type: Boolean, default: false },
  allowedVoters: { type: [String], default: [] },
  endedEarly: { type: Boolean, default: false },
  candidates: [candidateSchema],
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.Election || mongoose.model('Election', electionSchema);
