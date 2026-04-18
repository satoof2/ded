import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import crypto from 'crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { User, Authenticator } from './models.js';

dotenv.config();

const app = express();
app.use(express.json());
// 開発用にフロントエンドのポートからのCORSを許可
app.use(cors({ origin: 'http://localhost:5189', credentials: true }));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/passkey_db';
const RP_NAME = 'Passkey Sample App';
const RP_ID = 'localhost';
const origin = `http://${RP_ID}:5189`;

mongoose.connect(MONGO_URI).then(() => console.log('MongoDB connected')).catch(console.error);

// デモ用のインメモリ・チャレンジストア（実際の運用ではRedisやExpress Session等を推奨）
const challengeStore = new Set();

// 1. 登録オプションの生成
app.post('/api/generate-registration-options', async (req, res) => {
  try {
    const { username, displayName } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required' });

    let user = await User.findOne({ username });
    if (!user) {
      user = await User.create({ username, displayName: displayName || username });
    }

    const userAuthenticators = await Authenticator.find({ user: user._id });

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userID: new Uint8Array(Buffer.from(user._id.toString())),
      userName: user.username,
      userDisplayName: user.displayName,
      attestationType: 'none',
      excludeCredentials: userAuthenticators.map(auth => ({
        id: auth.credentialID,
        type: 'public-key',
        transports: auth.transports,
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'preferred',
      },
    });

    user.currentChallenge = options.challenge;
    await user.save();

    res.json(options);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

// 2. 登録の検証
app.post('/api/verify-registration', async (req, res) => {
  try {
    const { username, response } = req.body;
    const user = await User.findOne({ username });
    if (!user) return res.status(400).json({ error: 'User not found' });

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: user.currentChallenge,
      expectedOrigin: origin,
      expectedRPID: RP_ID,
    });

    if (verification.verified) {
      const { registrationInfo } = verification;
      const { credential, credentialDeviceType, credentialBackedUp } = registrationInfo;

      await Authenticator.create({
        credentialID: credential.id,
        credentialPublicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        credentialDeviceType,
        credentialBackedUp,
        user: user._id,
        transports: credential.transports || [],
      });

      user.currentChallenge = undefined;
      await user.save();

      return res.json({ verified: true, message: 'Passkey registered successfully!' });
    }
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message });
  }
});

// 3. 認証オプションの生成
app.post('/api/generate-authentication-options', async (req, res) => {
  try {
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: [], // 空配列にすることで、ブラウザに保存された既存のパスキー（Resident Keys）を自動探索させます
      userVerification: 'preferred',
    });
    
    // 生成したチャレンジをストアに保存（検証時に使用）
    challengeStore.add(options.challenge);

    res.json(options);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. 認証の検証
app.post('/api/verify-authentication', async (req, res) => {
  try {
    const { response } = req.body;

    // クレデンシャルIDからAuthenticatorを検索し、紐づくUserをpopulate（取得）する
    const authenticator = await Authenticator.findOne({ credentialID: response.id }).populate('user');
    if (!authenticator) return res.status(400).json({ error: 'Authenticator not found' });

    const user = authenticator.user;

    const verification = await verifyAuthenticationResponse({
      response,
      expectedOrigin: origin,
      expectedRPID: RP_ID,
      expectedChallenge: (challengeStr) => {
          // ストアに存在するチャレンジであれば有効（リプレイ攻撃対策として検証後に削除）
          if (challengeStore.has(challengeStr)) {
             challengeStore.delete(challengeStr);
             return true;
          }
          return false;
      },
      credential: {
        id: authenticator.credentialID,
        publicKey: authenticator.credentialPublicKey,
        counter: authenticator.counter,
        transports: authenticator.transports,
      },
    });

    if (verification.verified) {
      authenticator.counter = verification.authenticationInfo.newCounter;
      await authenticator.save();

      return res.json({ verified: true, username: user.username, displayName: user.displayName });
    }
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message });
  }
});

// ユーザ名の更新 (ログイン後)
app.post('/api/update-user', async (req, res) => {
  try {
    const { username, newDisplayName } = req.body;
    const user = await User.findOne({ username });
    if (user) {
      user.displayName = newDisplayName;
      await user.save();
      res.json({ success: true, displayName: user.displayName });
    } else {
      res.status(404).json({ error: 'User not found' });
    }
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// 5. 任意の文字列の署名オプションの生成
app.post('/api/generate-sign-options', async (req, res) => {
  try {
    const { username, message } = req.body;
    if (!username || !message) return res.status(400).json({ error: 'Username and message required' });

    const user = await User.findOne({ username });
    if (!user) return res.status(400).json({ error: 'User not found' });

    const userAuthenticators = await Authenticator.find({ user: user._id });
    const allowCredentials = userAuthenticators.map(auth => ({
      id: auth.credentialID,
      type: 'public-key',
      transports: auth.transports,
    }));

    // メッセージのハッシュをチャレンジとして使用する（SHA-256）
    const challengeBuffer = crypto.createHash('sha256').update(message).digest();

    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials,
      userVerification: 'preferred',
      challenge: challengeBuffer,
    });

    res.json(options);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 6. 署名の検証
app.post('/api/verify-sign', async (req, res) => {
  try {
    const { username, message, response } = req.body;
    const user = await User.findOne({ username });
    if (!user) return res.status(400).json({ error: 'User not found' });

    const authenticator = await Authenticator.findOne({ credentialID: response.id });
    if (!authenticator) return res.status(400).json({ error: 'Authenticator not found' });

    const verification = await verifyAuthenticationResponse({
      response,
      expectedOrigin: origin,
      expectedRPID: RP_ID,
      expectedChallenge: (challengeString) => {
          // challengeString は送られてきた base64url 化されたチャレンジ
          const expectedBuffer = crypto.createHash('sha256').update(message).digest();
          const expectedBase64url = Buffer.from(expectedBuffer).toString('base64url');
          return challengeString === expectedBase64url;
      },
      credential: {
        id: authenticator.credentialID,
        publicKey: authenticator.credentialPublicKey,
        counter: authenticator.counter,
        transports: authenticator.transports,
      },
    });

    if (verification.verified) {
      authenticator.counter = verification.authenticationInfo.newCounter;
      await authenticator.save();
      
      return res.json({ verified: true, signature: response.response.signature });
    }
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message });
  }
});

const PORT = 3024;
app.listen(PORT, () => console.log(`Backend running on http://localhost:${PORT}`));
