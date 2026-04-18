# ローカル起動方法

本アプリケーションは、フロントエンド（React/Vite）とバックエンド（Node.js/Express + MongoDB）の2つの環境を立ち上げる必要があります。

## 手順 1: バックエンド（APIサーバー・データベース）の起動

1. ターミナルを開き、`backend` フォルダへ移動します。
   ```bash
   cd backend
   ```
2. Docker を用いて MongoDB をバックグラウンドで起動します。
   ```bash
   docker compose up -d
   ```
3. 必要なパッケージをインストールし、サーバーを起動します。
   ```bash
   npm install
   npm start
   ```
   > サーバーは `http://localhost:3024` で起動します。

## 手順 2: フロントエンド（React）の起動

1. もう一つ別のターミナルを開き、プロジェクトのルートフォルダ（`package.json` がある場所）へ移動します。
2. 必要なパッケージをインストールし、開発サーバーを起動します。
   ```bash
   npm install
   npm run dev
   ```
3. 表示されたURL（通常は `http://localhost:5174`）をブラウザで開きます。
