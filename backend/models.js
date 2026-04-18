import mongoose from 'mongoose';

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  displayName: { type: String, required: true },
  currentChallenge: { type: String }
});

// Authenticator Schema (Stores Passkeys)
const authenticatorSchema = new mongoose.Schema({
  credentialID: { type: String, required: true, unique: true },
  credentialPublicKey: { type: Buffer, required: true },
  counter: { type: Number, required: true, default: 0 },
  credentialDeviceType: { type: String, required: true },
  credentialBackedUp: { type: Boolean, required: true },
  transports: [{ type: String }],
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
});

export const User = mongoose.model('User', userSchema);
export const Authenticator = mongoose.model('Authenticator', authenticatorSchema);
