# Friend Chat server

The backend uses plain JavaScript with ES modules (`import` and `export`).

From the project root in PowerShell:

```powershell
Set-Location .\server
Copy-Item .env.example .env
npm install
```

The example `MONGO_URI` points to a local MongoDB instance. Start MongoDB
locally, or replace the value in `.env` with your MongoDB connection string.
Keep the real `.env` private; Git ignores it. `PORT` defaults to `3000` if
unset.

Run `npm run dev` to start with nodemon, which restarts the server when source
files change, or run `npm start` to start without a watcher. The server starts
listening only after it connects to MongoDB.

In another terminal, check that Express is responding:

```powershell
curl.exe -i http://localhost:3000/api/health
```

Expect `200 OK` and `{"status":"ok"}`. Use your configured port if it differs.
This route checks that the HTTP server is running; it does not recheck
MongoDB on every request.

## Data models

MongoDB gives each document a unique `_id`. An `ObjectId` reference stores
another document's `_id`, not a copy of that document.

- **User:** `displayName` is the name shown in chat (up to 80 characters).
  `phone` is the normalized identifier for phone sign-in; `email` is optional
  for phone users. Email is trimmed and lowercased before validation. The
  unique indexes prevent duplicate phones or emails while allowing
  multiple users to omit either field. `username` is an optional unique
  handle: 3 to 30 letters, numbers, or underscores, stored lowercase.
- **Conversation:** `participants` contains exactly two different user IDs.
  `participantKey` is generated from those IDs in sorted order. A unique
  index on that key prevents duplicate conversations even if the same IDs
  are submitted in the opposite order. Use `Conversation.create()` to run
  validation and generate the key; don't change participants after creation.
  An index on `participants` helps find chats that include a given user.
- **Message:** `conversation` identifies the chat, `sender` identifies who
  wrote the message, `text` is trimmed and limited to 2,000 characters, and
  `createdAt` defaults to the creation time. The index on `conversation`,
  `createdAt`, and `_id` supports fetching a chat's newest messages first,
  with `_id` breaking ties when timestamps match.

References check ID format, not whether the referenced records exist.
The message routes check that the signed-in user belongs to the conversation.
Unique indexes are enforced by MongoDB once built, not by schema validation.
Run `npm test` for model and auth tests that don't need MongoDB.

## Phone signup and login with Twilio Verify

1. Create a [Twilio trial account](https://www.twilio.com/try-twilio). In
   the Console, go to **Identity > Verify > Overview > Try out Verify**.
   The **Services** page requires an upgrade to create a custom service;
   you can use Twilio's existing trial service instead.
2. Choose **SMS**, send a code to a verified test number, and confirm it in
   the Console. Copy the Service SID (`VA...`) from the sample API request
   path `/v2/Services/VA.../Verifications`. Follow the
   [Verify trial guide](https://www.twilio.com/docs/usage/trials/try-out-verify)
   to add another verified test number. Trial limits and country
   restrictions apply. On a paid account, you can create a custom Verify
   service with a six-digit code and use its Service SID instead.
3. In your existing server `.env`, set `TWILIO_ACCOUNT_SID` (`AC...`),
   `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`. Copy the first two from
   your Twilio account dashboard. Keep these values on the server only. Keep
   your existing `JWT_SECRET` if it's at least 32 characters, or generate
   a fresh random one:

```powershell
node --input-type=module -e "import { randomBytes } from 'node:crypto'; console.log(randomBytes(32).toString('hex'))"
```

4. Restart the server with `npm run dev`, then open the client and choose
   **Sign up** (username and international phone) or **Log in** (phone only).
   Enter the actual SMS code. Old test accounts can log in with real SMS
   for their registered number; use an unused, SMS-capable number to test
   signup. The fixed test code is no longer accepted as a shortcut.

To test the API from PowerShell, set `$phone` to your verified test number:

```powershell
$body = @{ mode = 'signup'; username = 'alice'; phone = $phone } | ConvertTo-Json
$requested = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/auth/request-otp' -ContentType 'application/json' -Body $body
$body = @{ challenge = $requested.challenge; otp = (Read-Host 'Enter the SMS code') } | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/auth/verify-otp' -ContentType 'application/json' -Body $body
```

For login, send `mode = 'login'` and omit `username`. The code request
returns a signed `challenge` that ties the phone and requested action to the
Twilio verification. The server only creates a signup account or returns a
JWT valid for 14 days after Twilio approves the code. Previously issued tokens
keep their original expiration. The SMS challenge still expires after 10 minutes.

Protected routes use `requireAuth` before the route handler.
The client sends `Authorization: Bearer <token>` (the token is in
`$result.token` above). The middleware checks the signature and expiration
and exposes the signed user ID as `req.userId`.

**Before a public launch:** Move off the trial, use HTTPS, configure budget
alerts and Twilio fraud controls, and store credentials securely. App rate
limits are in memory for this single-process MVP; use shared rate limits
before scaling out. Don't reuse local test accounts or secrets in production.

## User search and conversations

All three routes require a Bearer token. In PowerShell, reuse `$result.token`
from the sign-in example. Sign up a second user with a different verified
phone. Replace the example username and phone below with that user's details.

```powershell
$base = 'http://localhost:3000/api'
$headers = @{ Authorization = "Bearer $($result.token)" }

# Find one user by exact username (case-insensitive).
$friend = Invoke-RestMethod "$base/users/search?username=alice" -Headers $headers

# Or find the same user by exact phone. Encode the + as %2B.
$friend = Invoke-RestMethod "$base/users/search?phone=%2B12025550101" -Headers $headers

# Create the chat, or get the existing chat for the same pair.
$body = @{ userId = $friend.id } | ConvertTo-Json
$chat = Invoke-RestMethod "$base/conversations" -Method Post -Headers $headers -ContentType 'application/json' -Body $body

# List only chats that include the signed-in user.
Invoke-RestMethod "$base/conversations" -Headers $headers
```

- `GET /api/users/search` takes exactly one of `username` or `phone`.
  It returns `{ id, username, displayName, avatar }` or `404` if there's no match.
  `username` is `null` if unset. There is no partial search.
- `POST /api/conversations` takes `{ userId }` for the other participant.
  It returns `{ id, participantIds }` with `201` for a new conversation or
  `200` if it already exists. Self-chat and invalid IDs get `400`; an
  unknown user gets `404`.
- `GET /api/conversations` returns an array of `{ id, participantIds, friend }`
  objects, or `[]` if the signed-in user has no chats. `friend` includes the
  other participant's public profile, not their phone number.

`GET /api/profile` returns the signed-in user's own username, phone, and
avatar. `PATCH /api/profile` takes `{ username, avatar }`; `avatar` is `null`
or a PNG, JPEG, or WebP data URL up to 96 KB of image data. To change the
phone, call `POST /api/auth/phone/request-otp` with `{ phone }`, then
`POST /api/auth/phone/verify-otp` with `{ challenge, otp }`. Both calls
require the current user's Bearer token, and the challenge is bound to that
account. The old phone stays in place until Twilio approves the new one.

Before exposing phone lookup to real users, decide who can be found by
phone, rate-limit lookups, and avoid logging phone numbers in URLs.

## Conversation messages

Both routes require a Bearer token. The server looks up the conversation
by ID and checks that the user ID from the verified token appears in its
`participants` array. Missing conversations and conversations you don't
belong to both return `404`; malformed conversation IDs return `400`.

- `GET /api/conversations/:conversationId/messages?limit=20` returns up to
  the latest 20 messages as an array, oldest first within that batch. `limit`
  defaults to 50 and accepts integers from 1 to 100. Empty chats return `[]`.
- `POST /api/conversations/:conversationId/messages` takes `{ "text": "Hello!" }`,
  trims the text, and rejects blank or overlong text (over 2,000 characters).
  The sender comes from the token, not the request body. On a successful
  MongoDB write the API returns `201` with the saved message.

Text messages, including emoji, have `{ id, conversationId, senderId, text, createdAt }`.
To send a sticker, use `{ "stickerId": "hello" }` instead of `text`. The authenticated
`GET /api/conversations/stickers` lists the built-in choices. MongoDB stores the
sticker ID; responses and history include a `sticker` object instead of `text`.
`createdAt` is an ISO timestamp in either case.

- Send a photo with `{ "image": "data:image/jpeg;base64,..." }` instead of
  text or a sticker. The client compresses uploads and camera captures to
  256 KB before sending. Photos are saved in MongoDB message documents and
  returned only to conversation participants.
- `PATCH /api/conversations/:conversationId/messages/:messageId` with
  `{ text }` edits the signed-in author's text message.
  `DELETE` on the same path clears the message content and leaves a
  `deletedAt` marker so both participants see **Message deleted**.
- `DELETE /api/conversations/:conversationId` permanently deletes the chat
  and all its messages for both participants. Either participant can do
  this. It returns `204` on success.

Message creation and whole-chat deletion use MongoDB transactions to avoid
leaving messages behind when a send and delete overlap. Use Atlas or a
local replica set; standalone MongoDB does not support these operations.

```powershell
$messagesUrl = "$base/conversations/$($chat.id)/messages"
$body = @{ text = 'Hello!' } | ConvertTo-Json
Invoke-RestMethod $messagesUrl -Method Post -Headers $headers -ContentType 'application/json' -Body $body
Invoke-RestMethod "${messagesUrl}?limit=20" -Headers $headers
```

## Socket.IO

Socket.IO uses the same port and JWT as Express. Pass the **raw token** in
`auth.token` when connecting (no `Bearer ` prefix). Missing, invalid, or expired
tokens cause `connect_error`. A connected socket is disconnected when its JWT
expires; sign in again and reconnect with a fresh token. `CLIENT_ORIGIN`
defaults to `http://localhost:5173`; set it to your Vite origin if different.

| Event | Direction | Payload and response |
| --- | --- | --- |
| `conversation:join` | Client to server | `{ conversationId }`. Only participants can join. Replaces the previous room. Acknowledgement: `{ ok: true, presence: { userId, online, lastSeen } }` or `{ ok: false, error }`. |
| `conversation:leave` | Client to server | `{ conversationId }`. Stops message and friend presence updates for the chat. |
| `message:send` | Client to server | `{ conversationId, text }` or `{ conversationId, stickerId }`. The server checks membership again and saves with the JWT's user ID. Acknowledgement: `{ ok: true, message }` or `{ ok: false, error }`. |
| `conversation:new` | Server to both participants | `{ id }` after a new conversation is saved. The client reloads its chat list in the background. |
| `typing:set` | Client to server | `{ conversationId, typing }` for the joined conversation. Never includes a draft. |
| `typing:update` | Server to the other participant | `{ conversationId, userId, typing }`. The indicator also times out on the client. |
| `message:new` | Server to room | The saved message in the same shape as the HTTP response. Both socket sends and HTTP POSTs broadcast only after saving. |
| `message:updated` | Server to room | The edited message or a deleted-message marker. |
| `conversation:deleted` | Server to both participants | `{ id }`; removes the chat from both lists and closes it if open. |
| `presence:update` | Server to chat viewers | `{ userId, online }` for the selected friend; includes `lastSeen` when they go offline. |
| `chat:error` | Server to client | `{ event, error }` if an event fails and the client did not supply an acknowledgement callback. |

```javascript
// In a client with socket.io-client installed:
const socket = io('http://localhost:3000', { auth: { token } })
socket.on('connect_error', error => console.error(error.message))
socket.on('message:new', message => console.log(message))
socket.on('connect', () => {
  socket.emit('conversation:join', { conversationId }, result => {
    if (!result.ok) console.error(result.error)
  })
})
// After joining, from the composer:
socket.emit('message:send', { conversationId, text: 'Hi!' }, result => {
  if (!result.ok) console.error(result.error)
})
```

Join again on reconnect. A joined sender receives `message:new` too; use that
event to append to the UI, not both the acknowledgement and the broadcast.

Presence is tracked on one server process. The first active socket sets the
user's `online` flag; closing one of several tabs leaves it set. Closing the
last socket sets `online` to `false` and records `lastSeen`. Restarting clears
stale `online` flags without inventing a `lastSeen` time after a crash. Clients
do not receive a global presence broadcast; they only receive the selected
friend's status after an authorized room join.
