# Set up Inbox and Tools, step by step

For anyone, no programming needed. Words in **bold** are what you see on the screen. Do only the parts you want.
Details and limits are in [DESK.md](DESK.md) (Inbox) and [TOOLS.md](TOOLS.md) (Tools).

A key or password is pasted only into the page that asks for it, never into a chat.

## 1. Turn Inbox on

1. In the Hoprig dashboard open **Settings → Add-ons**.
2. At **Inbox** press **Turn on**. The first time takes a little longer: it installs what Inbox needs.
3. Press **Open Inbox**. It opens in a new tab. If nothing opens, allow pop-ups for the page and press again.

To use Inbox from your phone, or for the WhatsApp API and Instagram posts, set up **Settings → Public link** first.
The WhatsApp API needs the **Custom** kind, with your own address. (Some messages in Inbox call this page
"Add-ons, Public link": it is **Settings → Public link**.)

Inside Inbox the menu button (**More**, top of the chat list) leads to **Settings**. All accounts are added under
**Settings → Numbers**.

## 2. WhatsApp by QR code

The quickest way. It is not WhatsApp's official way and WhatsApp may block the number: use a separate number, and do
not send bulk messages.

1. **Settings → Numbers → Link WhatsApp**.
2. Give the number a name, then press **Show the QR**.
3. On the phone with that number: WhatsApp, **Linked devices**, **Link a device**, and scan the code.
4. No second screen? Press **Link with phone number instead**, type the number with its country code, press
   **Get the code**, and type the code on the phone.
5. Choose **Only you see it** or **Your team sees it**.

## 3. WhatsApp API (Meta's official way)

No groups and no earlier chats. Meta charges past 1,000 messages a month.

1. Set up the **Custom** public link (section 1).
2. At developers.facebook.com create an app with WhatsApp. Note the **Phone number ID**, an **Access token** and the
   **App secret**.
3. In Inbox: **Settings → Numbers → More → Connect the WhatsApp API**. Paste the three, press
   **Connect the WhatsApp API**.
4. Inbox shows a **Callback URL** and a **Verify token**. Paste both into your Meta app: WhatsApp, Configuration,
   Webhook.
5. Later: **Callback address** shows them again; **Paste a new token** when the number says **Needs a new token**.

## 4. Email

1. At your mail provider make an **app password** (not your normal password).
2. **Settings → Numbers → Add email** (or **Email** in the menu).
3. Type your email address, your name and the app password. Server names fill themselves for the usual providers;
   otherwise open **Server settings**.
4. Press **Add email**. Write from **Email** in the menu with **Write a mail**.

## 5. Telegram, Bluesky, Mastodon, YouTube, X, LinkedIn

Open **Settings → Numbers → Social accounts** and press the network's button. Each one shows its own short steps too.
Finish with **Connect**.

- **Telegram bot**: in Telegram open @BotFather, send `/newbot`, copy the token and paste it. Make a new bot: not the
  one Hoprig uses for your team. To post in a channel, make the bot its admin and type `@yourchannel` in **Channel
  for posts**. To read every message of a group: in @BotFather send `/setprivacy` and choose Disable.
- **Bluesky**: in Bluesky open Settings, Privacy and security, App passwords, and make one (tick direct messages).
  Paste your handle and that password.
- **Mastodon**: Preferences, Development, New application, with `read:accounts`, `read:notifications`,
  `read:statuses`, `write:statuses`, `write:media`. Paste your server name and the access token.
- **YouTube comments**: in Google Cloud make a project, turn on "YouTube Data API v3", set the consent screen to
  "In production", make an OAuth client of type "Desktop app", and paste the client ID and secret. Then press
  **Open the sign-in** and allow it. The browser ends on a page that cannot be reached: copy its whole address and
  paste it back into Inbox, within 15 minutes.
- **X (paid)**: X charges for every call. In the X developer console make an app, set the callback address to
  `http://127.0.0.1:53682/callback` and buy credits. Paste the client ID and type the most you want to spend a month
  (0 switches X off). Sign in as for YouTube.
- **LinkedIn (posts only)**: at linkedin.com/developers make an app, add "Share on LinkedIn" and "Sign In with
  LinkedIn using OpenID Connect", make a token with `openid`, `profile`, `w_member_social`, and paste it. It lasts
  60 days; then press **Sign in again**.

## 6. Instagram, Messenger and your Facebook Page

1. Make your Instagram a professional (Business or Creator) account and link it to your Facebook Page. In the
   Instagram app allow connected tools to access messages.
2. At developers.facebook.com create an app of type Business and add Messenger and Instagram.
3. In the Graph API Explorer get a user token with: `pages_show_list`, `pages_manage_metadata`, `pages_messaging`,
   `pages_read_engagement`, `pages_read_user_engagement`, `pages_manage_engagement`, `pages_manage_posts`,
   `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`, `instagram_content_publish`.
4. In the Access Token Debugger press "Extend Access Token". With that long token ask `me/accounts` and copy your
   Page's `access_token`. Copy the app secret from App settings, Basic.
5. In Inbox: **Settings → Numbers → Connect Facebook or Instagram**. Paste **Page access token** and **App secret**,
   tick what you want, press **Connect**.
6. Test from an account that has no role on your app. If its message does not appear or your reply is refused, apply
   at Meta for Advanced Access (App Review and Business Verification).

Instagram posts also need the public link.

## 7. Hosted social inbox (Zernio)

For networks with no way of their own here. Zernio is a paid service of another company, and your messages pass
through it.

1. At zernio.com make an account, connect your social accounts there, and make an API key.
2. In Inbox: **Settings → Numbers → Hosted social inbox**, paste the **Zernio API key**, press **Connect**.

## 8. Posts

1. Connect at least one account (sections 5 and 6), or open **Posts** in the menu and press
   **Connect AllsWeb Social** (make a key at allsweb.com/dashboard/api-tokens, paste it, **Show accounts**,
   **Add these accounts**).
2. **Posts → New post**: write the text, add pictures or video, tick the accounts, choose **When** (or leave it empty).
3. Press **Review**, then **Approve** (or **Approve and post now**). Nothing goes out without this, and an edit needs
   a new approval.
4. **Queue**, **Calendar** and **Posted** show what waits and what went.
5. **Queue times** sets the times that **Next free time** fills.
6. **Drafts from a feed → Add a feed** makes drafts from a blog or releases feed. They wait for your approval.

## 9. Follow-ups and campaigns

- **One chat**: in the chat's menu choose **Follow up if no answer**, set the hours and the message, **Set follow-up**.
- **By itself**: **Follow-ups** in the menu → **Follow up by itself**. Tick it, write the text, pick the numbers,
  **Save**. **Quiet hours** on the same page stops messages at night.
- **Campaigns** (WhatsApp API numbers only; Meta charges for each message):
  1. Record who agreed: in a chat's menu **They agreed to marketing**, or **Campaigns → Import a contact list (CSV)**
     (phone, name, proof).
  2. Have a template approved in your Meta app.
  3. Optional: **Add segment** to pick a group of people.
  4. **Add campaign**: number, template, who, how many a day, the hours. **Test send** to your own phone, then
     **Start**. **Pause** stops it.
- **First message on a QR number** is off. Turn it on under **Follow-ups → First message on a QR number** only for
  people who expect your message.
- **Overview** in the menu shows who wrote and who was answered.

## 10. Your team, rules and Tia

- **Settings → People**: **Add to Inbox**, then **Send a sign-in link**.
- **Settings → About the business** and **Opening hours**: what Tia may use in her drafts, and when you are open.
- **Rules** in the menu: **Add rule**, then **Approve**. A rule that names no number answers WhatsApp only.
- In a chat, the spark button (**Ask Tia**) summarises, translates or writes a reply. You send it yourself.

## 11. Tools

In the dashboard open **More → Tools**. Press **Add** to download a tool, **Open** to use it, **Remove** to free the
disk. **Update** appears when there is a newer one.

| Tool | How to use it |
| --- | --- |
| **Read aloud** | Nothing to add. **Open**, paste text, press **Read aloud**. |
| **Text to speech** | **Add** (about 200 MB on the disk). **Open**, paste Hindi (in Devanagari) or English, choose **Voice** and **Speed**, **Make audio**, then **Download**. |
| **Speech to text** | **Add** (about 70 MB). **Open**, choose the **Language**, press **Record** or **Choose a file**, then **Copy**. To use it for the microphone button too: **Settings → New sessions → Voice typing → Recognition: On this device**. With it added, voice notes in Inbox are written down too. |
| **Download and convert media** | The computer needs `ffmpeg`. **Add**. **Download**: paste the page address, choose **Get**. **Convert a file**: choose a file, **Convert to** and **Quality**. **Save** the result within 24 hours. |

## 12. Or just say it: chat and Tia

In a Hoprig chat, or to Tia (turn her on under **Settings → Tia**), say what you want in your own words, for example:

- "Make this provider use that model, then check it."
- "Use the cheaper provider for helpers in new chats."
- "Add Text to speech on the Tools page." (Tia)
- "Open the Inbox page."

Reading is done at once. A change waits for your yes on one card. Where a key, a sign-in or a password is needed, you
get an **Open the page** button and type it there yourself. Inbox's accounts and settings are set up only inside
Inbox: neither a chat nor Tia reads your customers' messages.
