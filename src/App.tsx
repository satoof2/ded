import React, { useState, useEffect } from 'react';
import { Fingerprint, MonitorSmartphone, ShieldCheck, LogOut, Edit2, Check, X, FileText } from 'lucide-react';
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import axios from 'axios';

const API_URL = 'http://localhost:3024/api';

export default function App() {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authUsername, setAuthUsername] = useState<string>(() => localStorage.getItem('authUsername') || '');
  const [inputUsername, setInputUsername] = useState('');
  const [displayName, setDisplayName] = useState(() => localStorage.getItem('displayName') || 'テストユーザー');
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(displayName);

  // ログイン時に同時に取得する決定論的シグネチャ結果（固定文字列 "aaaa" 用）
  const [loginDemoSig, setLoginDemoSig] = useState<string | null>(null);

  // 任意の文字列の署名用ステート
  const [signMessage, setSignMessage] = useState('');
  const [signHistory, setSignHistory] = useState<{ message: string, signature: string, prf: string | null, time: string }[]>([]);

  useEffect(() => {
    setEditName(displayName);
  }, [displayName]);

  const saveUsername = async () => {
    if (!editName.trim()) return;
    try {
      if (isLoggedIn) {
        await axios.post(`${API_URL}/update-user`, { username: authUsername, newDisplayName: editName });
      }
      setDisplayName(editName);
      localStorage.setItem('displayName', editName);
      setIsEditing(false);
      setStatus({ type: 'success', message: 'ユーザー名を更新しました。' });
      setTimeout(() => setStatus(null), 3000);
    } catch (error) {
      console.error(error);
      setStatus({ type: 'error', message: 'ユーザー名の更新に失敗しました。' });
    }
  };

  const handleRegister = async () => {
    if (!inputUsername.trim()) {
      setStatus({ type: 'error', message: 'ユーザー名を入力してください。' });
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      // 1. サーバーから登録オプション（チャレンジ等）を取得
      const resp = await axios.post(`${API_URL}/generate-registration-options`, {
        username: inputUsername.trim(),
        displayName: inputUsername.trim(),
      });
      const options = resp.data;

      // PRF拡張の利用を要求（対応している認証器の場合のみ有効になる）
      options.extensions = {
        ...options.extensions,
        prf: {}
      };

      // 2. ブラウザがAuthenticator（生体認証等）に登録を要求
      const attResp = await startRegistration(options);

      // 3. 得られたクレデンシャルデータをサーバーに送信し、検証・保存する
      const verificationResp = await axios.post(`${API_URL}/verify-registration`, {
        username: inputUsername.trim(),
        response: attResp,
      });

      if (verificationResp.data?.verified) {
        setStatus({ type: 'success', message: 'パスキーを登録しました！「ログイン」をお試しください。' });
      }
    } catch (error: any) {
      console.error(error);
      setStatus({ type: 'error', message: error.response?.data?.error || error.message || '登録に失敗しました。' });
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async () => {
    setLoading(true);
    setStatus(null);
    try {
      // 1. サーバーから認証オプション（チャレンジ等）を取得
      // 【ポイント】ユーザー名を送信しないことで、Discoverable Credentials の探索を有効化します。
      const optResp = await axios.post(`${API_URL}/generate-authentication-options`);
      const options = optResp.data;

      // 【1回のプロンプトで2種類の署名を実行】
      // ログイン用の認証を行うと同時に、固定文字列「aaaa」に対する決定論的出力(PRF)を要求します。
      const saltBuffer = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('aaaa')));
      options.extensions = {
        ...options.extensions,
        prf: {
          eval: {
            first: saltBuffer
          }
        }
      };

      // 2. ブラウザがAuthenticator（生体認証等）にログイン（署名）を要求
      // （※ここでアカウントの選択ポップアップが出現します）
      const asseResp = await startAuthentication(options);

      // 3. 得られた署名データをサーバーに送信して検証する
      const verificationResp = await axios.post(`${API_URL}/verify-authentication`, {
        response: asseResp,
      });

      if (verificationResp.data?.verified) {
        setIsLoggedIn(true);
        setAuthUsername(verificationResp.data.username);
        localStorage.setItem('authUsername', verificationResp.data.username);

        // サーバー側のユーザー名と同期する
        if (verificationResp.data.displayName) {
          setDisplayName(verificationResp.data.displayName);
          localStorage.setItem('displayName', verificationResp.data.displayName);
        }

        // 同時に生成されたPRFデータの抽出と表示
        let prfResultBase64 = null;
        if ((asseResp.clientExtensionResults as any)?.prf?.results?.first) {
           const prfBuffer = (asseResp.clientExtensionResults as any).prf.results.first;
           prfResultBase64 = btoa(String.fromCharCode(...new Uint8Array(prfBuffer)));
        }
        setLoginDemoSig(prfResultBase64);

        setStatus({ type: 'success', message: 'ログインに成功しました！' });
      }
    } catch (error: any) {
      console.error(error);
      setStatus({ type: 'error', message: error.response?.data?.error || error.message || 'ログインがキャンセルされたか、失敗しました。' });
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setStatus(null);
    setLoginDemoSig(null);
    setSignHistory([]);
    setSignMessage('');
  };

  const handleSign = async () => {
    if (!signMessage.trim()) return;
    setLoading(true);
    setStatus(null);
    try {
      // 1. オプション取得 (任意のメッセージをサーバーに渡し、ハッシュ化してチャレンジにする)
      const optResp = await axios.post(`${API_URL}/generate-sign-options`, {
        username: authUsername,
        message: signMessage
      });
      const options = optResp.data;

      // WebAuthn PRF拡張 - メッセージのハッシュを32バイトのSaltとして渡す
      const saltBuffer = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signMessage)));
      options.extensions = {
        ...options.extensions,
        prf: {
          eval: {
            first: saltBuffer
          }
        }
      };

      // 2. ブラウザで署名
      const asseResp = await startAuthentication(options);

      // 3. 得られた「署名」と「チャレンジ」が正しいかをバックエンドで検証する
      const verifyResp = await axios.post(`${API_URL}/verify-sign`, {
        username: authUsername,
        message: signMessage,
        response: asseResp
      });

      if (verifyResp.data?.verified) {
        // PRFの決定論的出力があればBase64化する
        let prfResultBase64 = null;
        if ((asseResp.clientExtensionResults as any)?.prf?.results?.first) {
           const prfBuffer = (asseResp.clientExtensionResults as any).prf.results.first;
           prfResultBase64 = btoa(String.fromCharCode(...new Uint8Array(prfBuffer)));
        }

        setSignHistory(prev => [
            { message: signMessage, signature: verifyResp.data.signature, prf: prfResultBase64, time: new Date().toLocaleTimeString() },
            ...prev
        ]);
        setStatus({ type: 'success', message: '正常に署名されました！' });
      }
    } catch (error: any) {
      console.error(error);
      setStatus({ type: 'error', message: error.response?.data?.error || error.message || '署名に失敗しました。' });
    } finally {
      setLoading(false);
    }
  };

  if (isLoggedIn) {
    return (
      <div className="auth-card user-view">
        <div className="avatar">
          <ShieldCheck size={40} color="#6366f1" />
        </div>
        
        {isEditing ? (
          <div className="edit-container">
            <input 
              type="text" 
              className="text-input"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              autoFocus
              placeholder="ユーザー名を入力"
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveUsername();
                if (e.key === 'Escape') { setIsEditing(false); setEditName(displayName); }
              }}
            />
            <div className="edit-actions">
              <button title="保存" className="icon-btn success" onClick={saveUsername}>
                <Check size={18} />
              </button>
              <button 
                title="キャンセル" 
                className="icon-btn danger" 
                onClick={() => { setIsEditing(false); setEditName(displayName); }}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        ) : (
          <div className="name-display">
            <h1>{displayName}</h1>
            <button className="edit-icon-btn" onClick={() => setIsEditing(true)} title="ユーザー名を編集">
              <Edit2 size={16} />
            </button>
          </div>
        )}

        <p className="subtitle">パスキーを用いて安全に認証されました。</p>

        <div style={{ background: 'rgba(0,0,0,0.2)', padding: '20px', borderRadius: '12px', border: '1px solid var(--glass-border)', marginTop: '24px', textAlign: 'left' }}>
          <h2 style={{ fontSize: '15px', marginBottom: '8px', color: 'var(--text-main)', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '8px' }}>
             🪄 ログイン時の同時生成（PRF出力）
          </h2>
          {loginDemoSig ? (
            <div className="sig-value" style={{color: "#22d3ee", borderColor: "rgba(34, 211, 238, 0.2)", fontSize: "12px"}}>
              {loginDemoSig}
            </div>
          ) : (
            <div className="sig-value" style={{color: "#f87171", fontSize: "12px"}}>
              お使いの端末はPRF機能に非対応です（設定が必要です）
            </div>
          )}
        </div>

        <div className="sign-container">
          <p className="subtitle" style={{marginBottom: "8px", marginTop: "10px"}}>任意の文字列を署名（データ証明のデモ）</p>
          <input 
            type="text" 
            className="text-input" 
            placeholder="署名するメッセージを入力" 
            value={signMessage}
            onChange={(e) => setSignMessage(e.target.value)}
          />
          <button 
            className="btn btn-primary" 
            style={{marginTop: "12px"}}
            onClick={handleSign}
            disabled={loading || !signMessage}
          >
            {loading ? <div className="spinner" /> : (
              <>
                <FileText size={18} />
                パスキーで署名する
              </>
            )}
          </button>
          
          {signHistory.length > 0 && (
            <div className="signature-history">
              <h3 className="history-title">署名の履歴と比較</h3>
              <p className="history-note">
                💡 <strong>同じ文字列を何度署名しても、署名文字列は毎回異なります！</strong><br/>
                （仕様により、セキュリティのための乱数や操作カウンタが署名データに含まれるためです）
              </p>
              <div className="history-list">
                {signHistory.map((item, index) => (
                  <div key={index} className="history-item">
                    <div className="history-header">
                      <span className="history-msg">📝 「{item.message}」</span>
                      <span className="history-time">{item.time}</span>
                    </div>
                    
                    <div style={{fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px"}}>
                      Signature (毎回変わる):
                    </div>
                    <div className="sig-value">{item.signature}</div>

                    <div style={{fontSize: "11px", color: "var(--text-muted)", marginTop: "8px", marginBottom: "4px"}}>
                      PRF Secret (決定論的):
                    </div>
                    {item.prf ? (
                      <div className="sig-value" style={{color: "#22d3ee", borderColor: "rgba(34, 211, 238, 0.2)"}}>
                        {item.prf}
                      </div>
                    ) : (
                      <div style={{fontSize: "12px", color: "#64748b"}}>お使いの端末はPRFに非対応です</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {status && (
          <div className={`status-message ${status.type === 'success' ? 'status-success' : 'status-error'}`}>
            {status.message}
          </div>
        )}

        <button className="btn btn-outline" onClick={handleLogout}>
          <LogOut size={20} />
          ログアウト
        </button>
      </div>
    );
  }

  return (
    <div className="auth-card">
      <div className="logo-container">
        <div className="logo-icon">
          <Fingerprint size={36} color="white" strokeWidth={1.5} />
        </div>
      </div>
      
      <h1>パスキーログイン</h1>

      <div style={{ marginBottom: '24px' }}>

        <button 
          className="btn btn-primary" 
          onClick={handleLogin}
          disabled={loading}
          style={{ padding: '16px', fontSize: '18px' }}
        >
          {loading ? <div className="spinner" /> : (
            <>
              <MonitorSmartphone size={24} />
              ログイン
            </>
          )}
        </button>

        <div className="divider" style={{ margin: '32px 0' }}>or</div>

        <h3 style={{ fontSize: '14px', marginBottom: '12px', color: 'var(--text-main)', textAlign: 'left' }}>
          初めての方（新規登録）
        </h3>
        <input 
          type="text" 
          className="text-input" 
          placeholder="希望のユーザー名を入力..." 
          value={inputUsername}
          onChange={(e) => setInputUsername(e.target.value)}
          style={{ textAlign: 'left', marginBottom: '16px' }}
        />

        <button 
          className="btn btn-outline" 
          onClick={handleRegister}
          disabled={loading || !inputUsername.trim()}
        >
          <Fingerprint size={18} />
          パスキーを新しく登録
        </button>
      </div>

      {status && (
        <div className={`status-message ${status.type === 'success' ? 'status-success' : 'status-error'}`}>
          {status.message}
        </div>
      )}
    </div>
  );
}
