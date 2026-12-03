const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  phoneNumber: { type: String, required: true, trim: true },
  electionCode: { type: String, required: true, uppercase: true, trim: true },
  hasVoted: { type: Boolean, default: false },
  receiptId: { type: String, default: '' },
  votedAt: { type: Date }
});

userSchema.index({ phoneNumber: 1, electionCode: 1 }, { unique: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);

