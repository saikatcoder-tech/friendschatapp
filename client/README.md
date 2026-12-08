# Friend Chat client

Start the [backend](../server/README.md) with MongoDB and Twilio Verify
configured. In another terminal, run these commands from the project root:

```powershell
Set-Location .\client
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` and `/socket.io` to the
backend on port `3000`. If you change that port, update `vite.config.js`.
A production host needs equivalent routing for both paths.

Sign up with a username and verified trial phone number in international
format, then enter the SMS code. For an existing account, choose **Log in**.
To try a conversation, use a different verified number in a second browser
window or profile, then use **Find a friend** to look it up.

## How state is shared

- `App` stores the JWT in `localStorage`, so the sign-in survives reloads
  and is shared by tabs on the same browser profile and app URL. Signing
  out in any tab signs out the others. New sessions expire 14 days after
  sign-in. The backend, not the client,
  verifies the JWT. `ChatWorkspace` adds it to API requests as a Bearer token
  and uses it to open one Socket.IO connection.
- `ChatWorkspace` owns the account profile, conversation list, and selected
  conversation ID. It passes that state and event handlers to
  `FriendSearch`, `ConversationList`, and `ChatWindow` as props.
- `PhoneSignIn` and `FriendSearch` own their forms. `ChatWindow` owns the
  active conversation's draft and messages. It loads the latest 50 messages,
  sends via HTTP, and merges live events by message ID so the sender doesn't
  see a duplicate when both HTTP and Socket.IO report the same message.

Chats are on the left and the selected conversation is on the right. On a
phone, use **Back to chats** to switch between them. Select **+** to find a
friend by exact username or phone. **Profile settings** lets you edit your
username and upload a PNG, JPEG, or WebP photo up to 20 MB. Larger photos
are resized and compressed in your browser before saving. A new phone number needs its own SMS
verification before it becomes your login number.

## Test live chat in two windows

1. Open the app in a normal and a private browser window. Sign in with two
   different verified phones and their SMS codes.
2. In each window, use phone search to find the other account and click
   **Open chat**. Both chat headers should say **Online**.
3. Send a message. It should appear once in both windows, without a reload.
   Only the receiving window animates it; messages from the saved history
   do not animate. The animation is disabled with reduced motion enabled.
4. Close or sign out of one window. The other should show **Last seen**.
   If the friend still has another connected tab, they stay online.
5. Reopen and sign back in as the same friend. The other window should show
   **Online** again.

To check live chat creation, leave the second account on its chat list and
start a new chat from the first account. The new row should appear without
refreshing. Type a draft to see **Typing…** in the other account's list and
animated dots if the chat is open. Use **Emojis** to insert an emoji into
text, or **Stickers** to send one from the built-in set. Sent stickers
remain in history after refreshing.

In a chat, use **Add photo** to pick a file or open **Use camera**. Both
options show a preview before you press **Send photo**. Camera access needs
permission and works on HTTPS or `localhost`. You can edit your own text
messages or delete any message you sent; both people see the change.
**Delete chat** asks for confirmation before permanently removing the
conversation and its full history for both people.
