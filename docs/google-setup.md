# Setting up Work highlights

Work highlights reads Gmail and Google Chat (read-only), asks Claude to pick out
achievements, appreciation, deadlines and updates, and lets you add each one to
your daily log. Message contents are not stored. The app needs a Node.js server,
such as Vercel; GitHub Pages cannot run its API routes.

## 1. Google Cloud

1. In [Google Cloud Console](https://console.cloud.google.com), create or choose
   a project that belongs to your Google Workspace organization.
2. Enable the **Gmail API** and the **Google Chat API**.
3. On the Google Chat API's **Configuration** page, fill in the app name, avatar
   URL and description. Interactive features can stay off.
4. On the OAuth consent screen, choose the **Internal** audience. Only accounts
   in your Workspace can then connect. **External** needs Google's verification
   for general use, because Gmail and Chat message access are restricted scopes.
5. Add the scopes `gmail.readonly`, `chat.spaces.readonly` and
   `chat.messages.readonly`.
6. Create an OAuth client of type **Web application** with these redirect URIs:
   - `http://localhost:3000/api/google/callback`
   - `https://YOUR-APP/api/google/callback`

A Workspace administrator may also need to allow the app.

## 2. Environment variables

Copy `.env.example` to `.env` and fill it in. On Vercel, add the same variables
in the project settings. Changing `TOKEN_ENCRYPTION_KEY` later means everyone has
to reconnect Google.

## Limits

Each summary reads up to 100 emails, and up to 100 messages from each of the 30
most recently active Chat spaces. The app says so when something was left out.
